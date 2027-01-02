// Steers a teammate round the quarterback when the simulation runs him
// through the drop. He sees the crossing coming, picks one side for the
// whole of it and eases back once past, or cuts straight back in where a
// teammate stands just beyond. Only the drawn teammate moves: the
// quarterback, the line and anyone meeting him at an intended mesh stay.
// Room the game has already given counts toward it, so only what is
// still missing is added.
import { animDt, playLead, aheadX, aheadY } from "../../js/gameday/motion.js";
import { scrambling } from "../../js/gameday/free-animation.js";
import { steer, moveDir, brake } from "../../js/sim/players.js";
import { runStep } from "../../js/sim/route-run.js";
import { POCKET, shaped } from "../../js/sim/pocket.js";
import { PA } from "../../js/sim/play-action.js";
import { SCREEN_PLAY, screenStart, screenPace, feetTo, bendTo, throughAt, runsScreenRoute } from "../../js/sim/screen-play.js";
import { SCREEN, screenRulesFor } from "../../js/sim/screen-rules.js";
import { LINE_SPLIT, FIELD_WIDTH, END_LINE_OPP } from "../../js/sim/field.js";
import { laidSide, leftFake } from "../camera/turn-room.js";
import { clamp, lerp, damp } from "./locomotion/math.js";
import { solidDrawn } from "./solid-drawn.js";

export const ROOM = 0.95; // yards between the two middles going by
export const FAKE_ROOM = 0.78; // and for the back the handoff is faked to
// A fake is only played when the back really comes within reach of the
// quarterback, and early enough in the drop for him to come out of it.
const WITHIN = 1.2; // yards between their middles as simulated, at most
const SPARE = 0.55; // seconds the drop must have left after they meet
const SURE = 0.75; // seconds ahead of the meeting that the plan is settled
const BEND = 0.45; // yards off his usual side the back's path may run and still be brought round
const SPAN = 0.35; // seconds either side of the meeting counted as part of it
const FAR = 1.3; // furthest he is moved here
const OUT = 3, BACK = 2, QUICK = 3; // yards a second out, back, and hurrying back
const GRIP = 14; // how quickly that speed changes, yards a second each second
const EARLY = 0.2, OPENS = 2; // seconds before he is needed that he is out; yards a second the way opens
const GIVEN = 0.08; // yards aside the game must have moved him for that side to be taken
const YIELD = 0.15; // and for a side already taken the other way to be given up
const TIE = 0.12; // nearer dead on than this either way is about as far
const ASTRAY = 0.3; // yards off on the other side, as drawn, that his own way outweighs what the game gave
const FLOOR = 0.75; // closest he comes to the quarterback to spare someone else
// Cutting back in behind the quarterback, clear of whoever stands beyond.
const TUCK = 4, TGRIP = 45; // yards a second in at most, and how quickly that speed changes
const CLEAR = 0.62; // yards kept from a lineman there
const GUARD = 0.73; // and from the quarterback while doing it
const AHEAD = 0.05, LAG = 0.06; // seconds looked on for the speed to take; seconds given to get going
const H = 0.05, N = 20; // look ahead in steps of this many seconds
const FAR_N = 80; // and to foresee a fake
let steps = N;

const MESH = new Set(["mesh", "shovel"]);
const WIDE = new Set(["OL", "DL", "EDGE"]);
const BUSY = new Set(["carry", "catch", "down", "mesh", "ride", "flip"]);

// The back a play-action handoff is faked to, or null on any other play.
// It is the back the simulation turns the quarterback toward, and the same
// man all through the play, live or on a tape.
export function fakeMate(s) {
  if (!s || !s.drop || !s.drop.fake || !s.offense) return null;
  const laid = s.playAction && s.playAction.rb != null && s.byId ? s.byId[s.playAction.rb] : null;
  if (laid && s.mesh && s.mesh.kind === "fake") return laid;
  const b = (s.byRole && s.byRole.rb) || s.offense.find((p) => p.role === "rb") || null;
  return b && !MESH.has(b.routeKey) ? b : null;
}
// Whether that back passing at `t` seconds after the snap takes the fake.
export const fakeAt = (s, t = s.t) => { const P = fakePlan(s); return !!P && Math.abs(t - P.t) <= SPAN; };

// Where each player was drawn in the frame `ctx` belongs to: { x, y } or null.
const DRAWN = new WeakMap();
export const drawnAt = (ctx, id) => { const L = DRAWN.get(ctx); return (L && L.find((it) => it.p.id === id)) || null; };

// Men who come to the quarterback on purpose: the back in a handoff, option
// or RPO mesh, the man taking a shovel, and whoever has the ball.
export const onPurpose = (p, s) => MESH.has(p.routeKey) || s.carrier === p.id || (!!s.mesh && s.mesh.rb === p.id && s.mesh.kind !== "fake" && Number.isFinite(s.mesh.at));

// ---- Where each will be.
// A measured body (sim/players.js) is moved ahead by the simulation's own
// steering on this scratch copy; earlier legs keep the sums below.
const B = { x: 0, y: 0, vx: 0, vy: 0, decel: 14, attrs: null, fatigue: 1, held: 1, faceTarget: null, facing: 0, down: 0, kin: null, startAt: 0, route: null, breaks: null };
const GO = { speedFrac: 1, arrive: true, speed: undefined };
const GHOST = { pts: null, idx: 0, run: {} };
let top = 8, acc = 9, dec = 14, real = false;
function body(p, earlier = false) {
  let a = p.attrs || {};
  if (earlier && a.was) a = a.was;
  real = a.body === 2 && a.speed > 0 && a.accel > 0 && a.lat > 0;
  B.attrs = a; B.fatigue = p.fatigue ?? 1; B.held = p.held ?? 1;
  B.x = p.x; B.y = p.y; B.vx = p.vx || 0; B.vy = p.vy || 0;
  top = (a.speed || 8) * (p.fatigue ?? 1) * (p.held ?? 1); acc = a.accel || 9; dec = (a.decel || 14) * (0.75 + 0.35 * (a.agility ?? 0.7));
  B.decel = a.decel || 14;
}
function toward(wx, wy) {
  const sp = Math.hypot(B.vx, B.vy), ws = Math.hypot(wx, wy);
  if (real) { if (ws < 1e-3) brake(B, H); else moveDir(B, wx, wy, ws / B.attrs.speed, H); return; }
  const up = sp < 0.5 || (ws > sp && (B.vx * wx + B.vy * wy) / (sp * ws) > 0.85), most = (up ? acc : dec) * H;
  let dx = wx - B.vx, dy = wy - B.vy; const l = Math.hypot(dx, dy);
  if (l > most) { dx *= most / l; dy *= most / l; }
  B.vx += dx; B.vy += dy;
}
// Near enough to how sim/players.js steers.
function go(x, y, k = 1, stop = true, speed = undefined) {
  if (real) { GO.speedFrac = k; GO.arrive = stop; GO.speed = speed; steer(B, x, y, H, GO); return; }
  const dx = x - B.x, dy = y - B.y, d = Math.hypot(dx, dy);
  let w = d < 0.05 ? 0 : top * k;
  if (stop) { const v = Math.hypot(B.vx, B.vy); if (d < (v * v) / (2 * B.decel) + 0.45) w = Math.min(w, Math.sqrt(2 * B.decel * Math.max(0, d - 0.05))); }
  toward(d > 1e-6 ? (dx / d) * w : 0, d > 1e-6 ? (dy / d) * w : 0);
}
const mark = (P, i) => { P[i * 2] = B.x; P[i * 2 + 1] = B.y; };
const on = (P, i) => { B.x += B.vx * H; B.y += B.vy * H; mark(P, i); };
const newPath = () => new Float64Array(N * 2 + 2);
const scrambled = (s, old) => !!s.scramble && (!old || s.t >= (s.scramble.t0 || 0));

// Whether vision hides this defender from the frame being worked on.
let unseen = null;
const hidden = (o) => !!unseen && unseen(o);

// Where the planned drop (s.dropPath) has the quarterback at `t`.
const AT = { x: 0, y: 0 };
export function pathAt(L, t, o = AT) {
  const n = L.length;
  if (t <= L[0].t) { o.x = L[0].x; o.y = L[0].y; return o; }
  if (t >= L[n - 1].t) { o.x = L[n - 1].x; o.y = L[n - 1].y; return o; }
  const h = L[1].t - L[0].t;
  let i = h > 0 ? Math.min(n - 2, Math.max(0, Math.floor((t - L[0].t) / h))) : 0;
  while (i > 0 && L[i].t > t) i--;
  while (i < n - 2 && L[i + 1].t < t) i++;
  const a = L[i], b = L[i + 1], u = clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);
  o.x = a.x + (b.x - a.x) * u; o.y = a.y + (b.y - a.y) * u;
  return o;
}
const pathOf = (s) => (Array.isArray(s.dropPath) && s.dropPath.length > 1 && Number.isFinite(s.dropPath[1].t) ? s.dropPath : null);

// ---- A fake the simulation lays out itself.
// Where the back and the quarterback meet on such a fake: { t, x, y, qx, qy,
// side, cross, path, out } or null. Read off s.playAction where there is
// one, else off an s.mesh set beside the quarterback's own path. (An
// earlier s.mesh only marks where the quarterback is.)
const LAID = new WeakMap(), LQ = { x: 0, y: 0 };
const fin = Number.isFinite;
export function laidFake(s) {
  const m = s && s.mesh;
  if (!m || m.kind !== "fake" || !fin(m.t) || !fin(m.x) || !fin(m.y) || !s.qbStart) return null;
  const had = LAID.get(m);
  if (had !== undefined) return had;
  const F = s.playAction && typeof s.playAction === "object" ? s.playAction : null, L = pathOf(s);
  let out = null;
  const own = !!F && F.rb != null && !!F.at && fin(F.at.x) && fin(F.at.y);
  if (own || (!F && L)) {
    const t = own && fin(F.t) ? F.t : m.t, x = own ? F.at.x : m.x, y = own ? F.at.y : m.y;
    let q = own && F.qb && fin(F.qb.x) && fin(F.qb.y) ? F.qb : L ? pathAt(L, t, LQ) : null;
    const leg = s.dropPlan && s.dropPlan.legs && s.dropPlan.legs[0];
    if (!q && leg && fin(leg.x1)) q = { x: leg.x1, y: leg.y1 };
    const gap = q ? Math.hypot(x - q.x, y - q.y) : 0;
    const marked = !own && leg && Math.hypot(x - leg.x1, y - leg.y1) < 0.3;
    if (q && !marked && gap > (own ? 0.2 : 0.45) && gap < 2.2) {
      const rb = s.byId && s.byId[own ? F.rb : m.rb], home = (rb && rb.home) || { x, y };
      const off = home.x - s.qbStart.x, beside = s.qbStart.y - home.y < 1.5 && Math.abs(off) > 0.6;
      const boot = s.drop && s.drop.boot && s.bootSide ? Math.sign(s.bootSide) : 0;
      let side = own && fin(F.side) && F.side ? Math.sign(F.side) : boot ? -boot : Math.sign(x - q.x) || 1;
      let cross = own && typeof F.cross === "boolean" ? F.cross : beside && Math.sign(off) !== side;
      if (!own && beside && !boot && y - q.y > Math.abs(x - q.x) * 1.2) { side = -Math.sign(off); cross = true; }
      const P = own && F.path && F.path.xs && F.path.ys && F.path.xs.length > 2 ? F.path : null;
      out = { id: own ? F.rb : m.rb, t, x, y, qx: q.x, qy: q.y, side, cross, beside, path: P, out: own && fin(F.out) ? F.out : t + 0.3,
        then: own && (F.then === "route" || F.then === "block") ? F.then : "", boot: own ? F.kind === "boot" : !!boot, ex: x + side * 0.8, ey: y + 0.8 };
      // Where the path leaves him.
      const X = own && F.exit && fin(F.exit.x) && fin(F.exit.y) ? F.exit : P ? laidAt(P, out.out) : null;
      if (X) { out.ex = X.x; out.ey = X.y; }
    }
  }
  LAID.set(m, out);
  return out;
}
// Where that path has the back at `t`, sixty samples a second.
export function laidAt(P, t, o = LQ) {
  const n = P.xs.length - 1, f = clamp(t * 60, 0, n), i = Math.min(n - 1, Math.floor(f)), u = f - i;
  o.x = P.xs[i] + (P.xs[i + 1] - P.xs[i]) * u; o.y = P.ys[i] + (P.ys[i + 1] - P.ys[i]) * u;
  return o;
}
// Until when he is on it.
const laidTill = (s, F) => (s.playAction && fin(s.playAction.off) ? Math.min(F.out, s.playAction.off) : F.out);

// `old`: shown again after the play, so the state holds how it ended.
function qbAhead(P, s, old, slow = 1) {
  // Out of the drop he brakes and is steered on his earlier legs.
  body(s.qb, s.phase === "live"); mark(P, 0);
  // Out of his drop under the player's hand he goes on as he is going.
  if (s.free && s.phase === "live" && scrambling(s)) { for (let i = 1; i <= steps; i++) on(P, i); return; }
  const d = s.drop, A = s.qbStart, E = s.dropTarget, live = s.phase === "live", mv = old ? null : s.moveInput, steered = !!mv && !!(mv.x || mv.y);
  let dropping = live && !!(d && A && E) && (old ? s.t < d.setTime && !scrambled(s, old) : !s.qbSet);
  const rb = d && d.fake && s.byRole ? s.byRole.rb : null;
  let rolls = live && d && d.boot && !s.scramble && !s.bootPlanted && !steered && !old;
  // Shown again, a laid boot is followed for as long as he is on it.
  if (old && live && d && d.boot && s.playAction && s.playAction.kind === "boot" && !scrambled(s, old)) {
    const L0 = pathOf(s);
    if (L0 && s.t < L0[L0.length - 1].t) { pathAt(L0, s.t); rolls = Math.hypot(B.x - AT.x, B.y - AT.y) < 0.4; }
  }
  const coasts = (s.phase === "yac" && !s.run) || (live && (steered || s.qbRunner || scrambled(s, old) || (old && !dropping)));
  // The planned path, carried along from wherever he is now.
  const L = live && (dropping || rolls) ? pathOf(s) : null, out = s.run && s.phase === "yac" && s.carryOut && Number.isFinite(s.carryOut.x) ? s.carryOut : null;
  let ox = 0, oy = 0, end = 0;
  if (L) {
    pathAt(L, s.t); ox = B.x - AT.x; oy = B.y - AT.y;
    end = rolls ? L[L.length - 1].t : Math.min(L[L.length - 1].t, d.setTime);
  }
  for (let i = 1; i <= steps; i++) {
    const t = s.t + i * H;
    if (L && t - H < end) {
      pathAt(L, t);
      B.vx = (AT.x + ox - B.x) / H; B.vy = (AT.y + oy - B.y) / H;
      dropping = t < d.setTime;
    } else if (out && t < out.t1) go(out.x, out.y, 1, true, out.peak > 0 ? out.peak : 4.5);
    else if (dropping) {
      const k = clamp(t / d.setTime, 0, 1);
      if (t < d.fake) go(rb && rb.home ? lerp(A.x, rb.home.x, 0.6) : A.x, A.y - 1);
      else go(lerp(A.x, E.x, k), lerp(A.y, E.y, Math.min(1, k * 1.15)), slow);
      dropping = t < d.setTime;
    } else if (rolls && t < d.setTime + 1.8) toward(s.bootSide * top * 0.397, 0.12 * top * 0.397);
    else if (live && !old && s.hitchUntil && t < s.hitchUntil) toward(0, 0.33 * top);
    else if (!coasts) toward(0, 0);
    on(P, i);
  }
}

// ---- The shaped pocket (sim/pocket.js).
const ease3 = (u) => { const k = clamp(u, 0, 1); return k * k * (3 - 2 * k); };
function rowAt(rows, t) {
  if (t <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++) if (t <= rows[i][0]) { const a = rows[i - 1], b = rows[i]; return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]); }
  return rows[rows.length - 1][1];
}
const inPocket = (s) => !!s.pocket && fin(s.pocket.x) && fin(s.pocket.depth) && fin(POCKET.backUp) && Array.isArray(POCKET.outside) && shaped(s);
function easeTo(wx, wy, rate) {
  const ex = wx - B.vx, ey = wy - B.vy, e = Math.hypot(ex, ey), k = e > rate * H ? (rate * H) / e : 1;
  B.vx += ex * k; B.vy += ey * k;
}
function trail(x, y, fvx, fvy, most, rate, gain = 4) {
  let wx = fvx + (x - B.x) * gain, wy = fvy + (y - B.y) * gain;
  const w = Math.hypot(wx, wy);
  if (w > most) { wx *= most / w; wy *= most / w; }
  easeTo(wx, wy, rate);
}
const sideOf = (s, p) => (Math.abs(p.home.x - s.ballX) < 0.3 ? 0 : p.home.x < s.ballX ? -1 : 1);
const roleOf = (s, p, r) => p.block.role || (p.pos === "TE" && (!r || r.pos === "EDGE" || r.pos === "DL") ? (Math.abs(p.home.x - s.ballX) > 2 * LINE_SPLIT ? "out" : "in") : "back");
const SPOT = { x: 0, y: 0 };
// Where he means to set at `t`, with `r` to block or nobody.
function spotIn(s, p, role, r, rx, ry, t, shift) {
  const K = s.pocket, side = sideOf(s, p), c = Math.max(0, t - (K.lag || 0) * ease3(t / 0.6));
  if (role === "back") {
    const ly = s.los - K.depth;
    if (!r) { SPOT.x = K.x + shift + (side || 1) * 1.2; SPOT.y = Math.min(s.los - 1.5, Math.max(p.home.y, ly + POCKET.backUp)); return SPOT; }
    const up = Math.min(K.depth - 1, POCKET.backUp + Math.max(0, 2.4 - c) * 1.1), dx = rx - K.x, dy = Math.max(0.5, ry - ly), l = Math.hypot(dx, dy);
    const reach = Math.min(up * 1.3, Math.max(1.6, l - 0.6));
    SPOT.x = K.x + shift + (Math.abs(dx) < 0.4 ? ((r.rush && r.rush.side) || 1) * 0.5 : (dx / l) * reach);
    SPOT.y = ly + Math.max(1.2, (dy / l) * reach);
    return SPOT;
  }
  const out = role === "out", home = p.home.x - s.ballX, grow = ease3((c - 0.6) / 1.4), start = s.los - p.home.y;
  let depth = rowAt(out ? POCKET.outside : POCKET.inside, c);
  let x = out ? home + side * rowAt(POCKET.wide, c) * (Math.abs(home) - 2 * LINE_SPLIT > 0.3 ? 0.5 : 1) : home * rowAt(POCKET.squeeze, c);
  if (!out) depth -= 0.15;
  depth += (start - 0.75) * (1 - ease3(c / 0.8));
  if (!r) depth -= (out ? 0.3 : POCKET.spare * (1 - 0.5 * ease3(c - 1.5))) * ease3(c);
  depth = depth * (1 + (((out ? K.scaleOut : K.scale) || 1) - 1) * grow) + (s.pocketCollapse || 0) * 0.5;
  const most = K.depth - (out ? POCKET.roomOut : POCKET.room + POCKET.roomEarly * clamp((K.depth - 4) / 2.5, 0, 1) * (1 - ease3((c - 1.95) / 0.75)));
  if (depth > most - 0.6) depth = most - 0.6 + 0.6 * (1 - 1 / (1 + (depth - most + 0.6) / 0.6));
  if (K.boot) { depth = Math.min(depth, start + 1.2 + 1.6 * ease3(t / 3)); x -= K.boot * 2.2 * ease3(t / 2.5); }
  SPOT.x = s.ballX + x + shift; SPOT.y = s.los - Math.max(depth, Math.min(start, 0.75) * 0.8);
  return SPOT;
}
// The rusher he was given at the snap, read off how the play went.
function givenMan(s, p) {
  if (Array.isArray(s.blocks)) for (const b of s.blocks) if (b.by === p.id && b.kind === "pass") { const r = s.byId[b.on]; return r && r.rush ? r : null; }
  const r = p.block.rusherId ? s.byId[p.block.rusherId] : null;
  return r && r.rush ? r : null;
}
const FREE = { speed: 5, vEnd: undefined, free: true, arrive: false, drive: undefined };
function chase(x, y, speed, vEnd, drive) { FREE.speed = speed; FREE.vEnd = vEnd; FREE.drive = drive; steer(B, x, y, H, FREE); }

// ---- A spare back after a laid fake holds in the hole behind the line
// (holdHole in sim/play-action.js).
const HOLE = PA.hole;
function holdsHole(s, p, F, old) {
  const k = p.block, D = s.free && s.free.def;
  if (F.then !== "block" || !k.help || !s.dropTarget) return false;
  if (old) return !givenMan(s, p);
  return !k.rusherId && k.stepT !== undefined && !s.qbRunner && !s.tucked && !(p.down > 0) && !(D && D.awake !== null && D.awake !== undefined);
}
function holdIn(s, p, F, qx, qy, t, shift, old) {
  const K = HOLE, h = Math.min(t, 0.6);
  let x = F.boot ? F.ex + F.side * K.drift : F.ex + shift;
  if (!F.boot && Math.abs(x - qx) < K.off) x = qx + (Math.abs(F.ex - qx) > 0.2 ? Math.sign(F.ex - qx) : F.side) * K.off;
  let y = Math.max(F.ey, B.y), fvy = 0;
  for (const o of s.blockers || []) {
    if (o.id === p.id || Math.abs(o.x + (o.vx || 0) * h - x) > K.lane) continue;
    const vy = Math.min(0, o.vy || 0), behind = o.y + vy * (0.15 + h) - K.behind;
    if (behind < y) { y = behind; fvy = vy; }
  }
  if (!old) for (const d of s.rushers || []) if (d.rush && d.rush.phase === "engaged" && Math.abs(d.x - x) <= K.lane * 0.8 && !hidden(d)) y = Math.min(y, d.y - K.behind);
  if (!F.boot) y = Math.max(y, Math.min(qy, s.dropTarget.y + 1) + K.front);
  let wx = (x - B.x) * 3, wy = fvy + (y - B.y) * 4;
  const w = Math.hypot(wx, wy);
  if (w > K.v) { wx *= K.v / w; wy *= K.v / w; }
  easeTo(wx, wy, K.ease);
}

// ---- Once the ball is out the simulation itself bends a free blocker in
// the shaped pocket round the quarterback (goBy in sim/pocket.js).
function goesBy(s, p, old) {
  const k = p.block;
  if (s.phase !== "air" || !k || k.by === undefined || !fin(POCKET.byQb) || !inPocket(s) || p.screenBlock) return false;
  if (old) {
    if (Array.isArray(s.blocks)) for (const b of s.blocks) if (b.by === p.id && b.t0 <= s.t && (b.t1 == null || b.t1 > s.t)) return false;
    return true;
  }
  if (p.status !== "blocking" || k.stepT === undefined || s.t - k.stepT > 0.05) return false;
  const r = k.rusherId ? s.byId[k.rusherId] : null;
  return !(r && r.rush && r.rush.phase === "engaged");
}

// ---- A screen man's way (sim/screen-play.js, sim/screen-rules.js).
function screenOf(s, p) {
  const r = p.route;
  if (s.physics !== 2 || !r || !r.pts || !r.pts.length || r.run || !p.attrs || p.attrs.body !== 2) return null;
  if (r.legal) { const R = screenRulesFor(s, p.id); return R && R.body && fin(R.holdX) ? R : null; }
  return runsScreenRoute(s, p) ? OWN_WAY : null;
}
const OWN_WAY = {}, AIM = { x: 0, y: 0 };
const inField = (x) => clamp(x, 3, FIELD_WIDTH - 3);
// One step of it. Returns the waypoint he is on, or -1 once settled.
function screenLeg(s, p, R, i, t, start) {
  const K = SCREEN_PLAY, pts = p.route.pts, own = R === OWN_WAY;
  if (!own && t > R.turnAt && !(s.phase === "air" && R.safe)) {
    const up = R.bubble || R.kind === "shovel";
    feetTo(B, R.turned ? R.upX : inField(B.x + R.side * (R.bubble ? SCREEN.bubbleUpOut : SCREEN.upOut)), R.turned ? R.upY : Math.min(s.los + SCREEN.upTo, END_LINE_OPP - 2), up ? K.bubbleUp : K.up, 0, H, K.upRate);
    return i;
  }
  if (t < start) { easeTo(0, 0, K.feet); return i; }
  if (i < 0) { easeTo(0, 0, B.attrs.decel); return i; }
  if (own) {
    const j = Math.min(i, pts.length - 1), w = pts[j], last = j === pts.length - 1;
    bendTo(pts, j, B.x, B.y, AIM);
    feetTo(B, AIM.x, AIM.y, p.route.key === "stalk" ? K.stalkPace : screenPace(p, j, B), last ? 0 : K.through, H);
    if (last) return Math.hypot(w.x - B.x, w.y - B.y) < 0.45 ? -1 : j;
    return throughAt(pts, j, B.x, B.y) ? j + 1 : j;
  }
  const eased = clamp(1 - (R.turnAt - t) / K.ease, 0, 1), holdY = lerp(R.holdY, Math.max(R.holdY, s.los + K.easeTo), eased);
  if (i >= pts.length) { feetTo(B, inField(R.holdX + R.side * SCREEN.slide), holdY, K.slide + eased * 1.5, eased * 1.5, H); return i; }
  const w = pts[i], past = (B.x - w.x) * R.side > 0 && Math.abs(B.y - w.y) < 1.5;
  if (i === pts.length - 1) {
    feetTo(B, inField(R.holdX + R.side * SCREEN.slide * 0.5), holdY, screenPace(p, i, B), K.slide, H);
    return Math.hypot(w.x - B.x, w.y - B.y) < 0.8 || past ? i + 1 : i;
  }
  bendTo(pts, i, B.x, B.y, AIM);
  feetTo(B, AIM.x, AIM.y, screenPace(p, i, B), K.through, H);
  return throughAt(pts, i, B.x, B.y) || past ? i + 1 : i;
}

// Along his called route or to where he sets up in protection; on as he
// is going when that is unknown or would give away the coverage.
function mateAhead(P, s, p, Q, old, gain, plan = false) {
  const r = p.route, pts = r && r.pts, live = s.phase === "live";
  const run = r && r.run && r.run.legs && r.run.legs.length ? r.run : null;
  // Receivers off the route runner keep their earlier legs (sim/engine.js).
  const scr = screenOf(s, p);
  body(p, !!r && !scr && !r.block && (!run || (!old && run.left)) && !p.block && !(s.run && s.phase === "yac"));
  mark(P, 0);
  const sp = Math.hypot(B.vx, B.vy);
  const start = scr ? screenStart(p) : run && Number.isFinite(p.startAt) ? p.startAt : r ? (r.delay || 0) + (p.releaseDelay || 0) : 0, called = (live || s.phase === "air") && !scrambled(s, old) && !p.screenBlock;
  const laid = s.mesh && s.mesh.kind === "fake" ? laidFake(s) : null, till = laid && laid.id === p.id && called ? laidTill(s, laid) : -1;
  const waits = s.t < start;
  let blocks = !!p.block && live && called && !!p.home && (old || p.status === "blocking");
  let runs = called && !!pts && pts.length > 0 && !r.block && !r.stalk && !blocks && !r.vsMan && !p.busted;
  if (runs) runs = old ? plan > 1 || (till >= 0 ? s.t < till + 0.8 : s.t < start + 0.8 && (sp < 0.3) === waits) : (p.status === "route" || p.status === "check") && !r.sideline && !p.contact && r.idx < pts.length;
  let man = blocks && !old && p.block.rusherId ? s.byId[p.block.rusherId] : null;
  let help = null, twin = null, beaten = false, leg = 0;
  if (scr && called && !blocks && !(s.phase === "air" && s.ball && s.ball.targetId === p.id)) {
    runs = old ? plan > 1 || (s.t < start + 0.6 && (sp < 0.3) === waits) : (p.status === "route" || p.status === "check" || p.status === "settled") && fin(r.idx);
    if (runs && !old) leg = scr === OWN_WAY && p.status === "settled" ? -1 : r.idx;
  } else if (scr) runs = false;
  const cup = blocks && inPocket(s);
  // A rusher out of sight tells nothing of where he goes.
  if (man && hidden(man)) { if (plan) man = null; else blocks = false; }
  if (cup) {
    if (blocks && old && plan > 1) man = givenMan(s, p);
    else if (man && !(man.rush && man.rush.phase === "approach")) {
      if (man.rush && man.rush.phase === "free" && !(p.down > 0) && !plan) beaten = true; else blocks = false;
    } else if (blocks && !man && !old && !p.block.rusherId && p.block.help) {
      let nd = 3.5;
      for (const o of s.rushers || []) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < nd && !hidden(o) && o.rush && o.rush.phase === "free" && !(o.down > 0) && !o.rush.chaseFake && o.y > p.y - 1 && (!p.block.only || p.block.only.has(o.id))) { nd = d; help = o; } }
      const o = !help && p.block.dbl ? s.byId[p.block.dbl] : null;
      if (o && o.rush && o.rush.phase !== "free" && o.rush.blockerId && !hidden(o)) twin = s.byId[o.rush.blockerId] || null;
    }
  } else if (man && !(man.rush && man.rush.phase === "approach")) blocks = false;
  else if (blocks && !man && p.block.help && !old && !p.block.rusherId) {
    let nd = 4;
    for (const o of s.rushers || []) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < nd && !hidden(o) && o.rush && o.rush.phase !== "engaged" && (!p.block.only || p.block.only.has(o.id))) { nd = d; help = o; } }
  }
  // Leading a run that is being played out (sim/run-film.js).
  const leads = s.run && s.phase === "yac" && p.home && (p.pos === "FB" || p.pos === "TE") ? (s.run.side || 0) * (s.run.runType === "wideZone" ? 2.6 : 0.5) : null;
  let k = old || !r ? 0 : r.idx, sat = false;
  // His planned route, run ahead on a copy. A break the coverage decides
  // is not foreseen live.
  let ghost = !!runs && !!run && real && (old || (!run.left && (!run.covert || plan))), stopAt = -1;
  if (ghost) {
    GHOST.run.left = GHOST.run.wallEnd = GHOST.run.give = GHOST.run.ease = undefined;
    Object.assign(GHOST.run, run); GHOST.pts = pts; GHOST.idx = old ? 0 : r.idx;
    B.route = GHOST; B.startAt = start;
    if (old) {
      let j = 0;
      if (plan <= 1 && p.breaks) for (const b of p.breaks) { if (b.t > s.t) break; for (let q = j; q < run.legs.length - 1; q++) if (run.legs[q].i === b.idx) { j = q + 1; break; } }
      GHOST.run.k = j; GHOST.run.cutT = -9; GHOST.run.give = null;
    }
    if (!old) for (let q = GHOST.run.k; q < run.legs.length; q++) { const L = run.legs[q]; if (L.end === "sit" || (run.sits && pts[L.i] && pts[L.i].window)) { stopAt = q; break; } }
    if (!run.legs[GHOST.run.k]) ghost = false;
  }
  const body2 = s.physics === 2;
  const role = cup ? roleOf(s, p, man) : "", shift = cup && !old ? s.pocket.shift || 0 : 0, from = cup && man ? (old ? (man.trail && man.trail[0] && man.trail[0].t < 0.2 && man.trail[0]) || man.truePre || man.show || man.home || man : man) : null;
  const off = cup && (!!s.pocket.boot || (!old && (!!s.tucked || !!s.escapeDir || (!!s.qbSet && Math.abs(s.qb.x - s.pocket.x) > 2.5))));
  const setTop = role === "out" ? POCKET.setOut : POCKET.setIn;
  const hole = till >= 0 && blocks && cup && !man && !help && holdsHole(s, p, laid, old);
  let ox = 0, oy = 0;
  if (till > s.t && laid.path) { laidAt(laid.path, s.t); ox = B.x - LQ.x; oy = B.y - LQ.y; }
  for (let i = 1; i <= steps; i++) {
    if (s.t + i * H <= till) {
      const t = s.t + i * H;
      if (laid.path) {
        laidAt(laid.path, t);
        B.vx = (LQ.x + ox - B.x) / H; B.vy = (LQ.y + oy - B.y) / H;
      } else if (t < laid.t) { B.vx = (laid.x - B.x) / Math.max(H, laid.t - t + H); B.vy = (laid.y - B.y) / Math.max(H, laid.t - t + H); }
    } else if (ghost) {
      const t = s.t + i * H;
      if (sat) toward(0, 0);
      else if (stopAt >= 0 && GHOST.run.k >= stopAt && t > s.t + 0.3) { /* on as he is going */ }
      else { const res = runStep(B, t - H / 2, H); if (res !== "run" && res !== "wait") { sat = true; toward(0, 0); } }
    } else if (runs && scr) {
      leg = screenLeg(s, p, scr, leg, s.t + i * H, start);
    } else if (runs) {
      const w = pts[k];
      if (s.t + i * H < start || sat) toward(0, 0);
      else if (w) {
        go(w.x, w.y, r.pace || 1, !!w.stop);
        if (Math.hypot(w.x - B.x, w.y - B.y) < (w.stop ? 0.4 : 0.8)) { if (w.stop) sat = true; else k++; }
      }
    } else if (blocks && cup) {
      const qx = Q[i * 2 - 2], qy = Q[i * 2 - 1], t = i * H;
      if (man) {
        // Over the length of a fake his man is taken to come in at the launch point.
        let rx = from.x + (man.vx || 0) * t, ry = from.y + (man.vy || 0) * t;
        if (plan) {
          const dx = s.pocket.x - from.x, dy = s.los - s.pocket.depth - from.y, l = Math.hypot(dx, dy) || 1, e = Math.max(0, t - Math.max(0, 0.25 - s.t));
          const g = Math.min(Math.max(0, l - 2), (e * e * 5) / (e + (s.t < 0.5 ? 0.4 : 0.01)));
          rx = from.x + (dx / l) * g; ry = from.y + (dy / l) * g;
        }
        const g = Math.hypot(rx - B.x, ry - B.y);
        if (beaten) {
          const since = (fin(man.rush.shedAt) ? s.t - man.rush.shedAt : 1) + t;
          if (Math.hypot(qx - B.x, qy - B.y) <= 1.5) brake(B, H, 0.8);
          else if (g > 1) chase(rx, ry, since < 1.2 ? 4.6 : 3.6, 1.5, 1);
          else if (since < 1.2) easeTo((man.vx || 0) * 0.6, (man.vy || 0) * 0.6, 8);
          else brake(B, H, 0.8);
        } else if (g < POCKET.meet) toward(0, 0);
        else {
          let { x, y } = spotIn(s, p, role, man, rx, ry, s.t + t, shift);
          const l = Math.hypot(rx - qx, ry - qy) || 1;
          if (off && (role === "back" || !s.pocket.boot)) { const reach = role === "back" ? 2.2 : Math.min(l * 0.6, 3.5); x = qx + ((rx - qx) / l) * reach; y = qy + ((ry - qy) / l) * reach; }
          if (role !== "back") trail(x, y, 0, 0, setTop, POCKET.setEase);
          else if (!off && Math.hypot(x - B.x, y - B.y) > 3) chase(x, y, 6, 1);
          else trail(x, y, 0, 0, 5, 10);
        }
      } else if (help) {
        const rx = help.x + (help.vx || 0) * t, ry = help.y + (help.vy || 0) * t, l = Math.hypot(qx - rx, qy - ry) || 1;
        chase(rx + ((qx - rx) / l) * 0.9, ry + ((qy - ry) / l) * 0.9, POCKET.helpGo, undefined);
      } else if (hole) holdIn(s, p, laid, qx, qy, t, shift, old);
      else if (twin) trail(twin.x + (twin.vx || 0) * t + (p.block.dblSide || 1) * 0.8, twin.y + (twin.vy || 0) * t + 0.3, twin.vx || 0, twin.vy || 0, 3.6, 8, 5);
      else {
        const a = spotIn(s, p, role, null, 0, 0, s.t + t + 0.1, shift), ax = a.x, ay = a.y, b = spotIn(s, p, role, null, 0, 0, s.t + t, shift);
        trail(b.x, b.y, (ax - b.x) * 10, (ay - b.y) * 10, setTop, POCKET.setEase);
      }
    } else if (blocks) {
      // As sim/rush.js sets him.
      const qx = Q[i * 2 - 2], qy = Q[i * 2 - 1], t = i * H;
      const deep2 = body2 ? 1.4 + Math.max(0, s.t + t - 0.8) * 1.5 : 0;
      if (man && body2) {
        const tackle = p.pos === "TE" && (man.pos === "EDGE" || man.pos === "DL"), rx = man.x + (man.vx || 0) * t, ry = man.y + (man.vy || 0) * t;
        const edge = tackle && !!man.rush.edge, x0 = p.home.x + (edge ? (B.x < s.ballX ? -1.2 : 1.2) : 0);
        const y = tackle ? Math.max(qy + 1.5, s.los - (edge ? Math.min(6, deep2 + 1.4) : Math.min(4.5, deep2))) : Math.min(qy + 2.5, s.los - 0.5);
        const x = rx + (qx - rx) * clamp((y - ry) / ((qy - ry) || -1), 0, 1);
        if (Math.hypot(rx - B.x, ry - B.y) < 1.15) toward(0, 0);
        else go(tackle ? clamp(x, x0 - 2.5, x0 + 2.5) : clamp(x, qx - 4.5, qx + 4.5), y);
      } else if (man) {
        const edge = p.pos === "TE" && (man.pos === "EDGE" || man.pos === "DL"), deep = edge && man.rush.edge, rx = man.x + (man.vx || 0) * t, ry = man.y + (man.vy || 0) * t;
        const y = edge ? Math.max(qy + 1.2, s.los - (deep ? 2.6 : 2.2)) : Math.min(qy + 2.5, s.los - 0.5), x0 = p.home.x + (deep ? (B.x < s.ballX ? -0.9 : 0.9) : 0);
        const x = rx + (qx - rx) * clamp((y - ry) / ((qy - ry) || -1), 0, 1);
        if (Math.hypot(rx - B.x, ry - B.y) < 1.15) toward(0, 0);
        else go(edge ? clamp(x, x0 - 2.5, x0 + 2.5) : clamp(x, qx - 4.5, qx + 4.5), y);
      } else if (help) go(help.x + (help.vx || 0) * t, help.y + (help.vy || 0) * t - 0.8);
      else if (body2) go(p.home.x, Math.max(qy + 1.5, s.los - Math.min(deep2, 4.5)));
      else go(p.home.x, Math.max(qy + 1.2, s.los - 2.2));
    } else if (leads !== null) {
      go(p.home.x + leads, Math.max(B.y, s.los + 1.8), 0.55);
    } else if (gain && i * H < 0.4) {
      const v = Math.hypot(B.vx, B.vy), w = clamp(v + gain * H, 0, Math.max(sp, top));
      if (v > 1e-3) { B.vx *= w / v; B.vy *= w / v; }
    }
    on(P, i);
  }
}

// ---- Going round.
const rel = (P, R, x, y) => { for (let i = 0; i <= N; i++) { R[i * 2] = P[i * 2] - Q[i * 2] + x; R[i * 2 + 1] = P[i * 2 + 1] - Q[i * 2 + 1] + y; } };
const Q = newPath(), M = newPath(), R = newPath(), D = newPath(); // quarterback, mate, and mate from quarterback as simulated and as drawn

// ---- The fake.
// One plan shared by the back's detour and the quarterback's offer of the
// ball: { id, t, side }, the seconds after the snap at which they meet and
// the side of the quarterback the back goes by on (1 is +x, his right).
// Decided in live play and kept for every showing of the same snap after.
const PLANS = new WeakMap(), PQ = new Float64Array(FAR_N * 2 + 2), PM = new Float64Array(FAR_N * 2 + 2);
function foresee(s, mate, old, first) {
  const d = s.drop;
  let st = s, p = mate;
  if (first) {
    // As it looked at the snap, for a play never shown live.
    const still = (o, at) => Object.assign(Object.create(o), { x: at.x, y: at.y, vx: 0, vy: 0, screenBlock: null });
    st = Object.assign(Object.create(s), { t: 0, phase: "live", scramble: null, qb: still(s.qb, s.qbStart) });
    p = still(mate, mate.home); old = true;
  }
  steps = clamp(Math.ceil((d.setTime + 0.2 - st.t) / H), 1, FAR_N);
  qbAhead(PQ, st, old, 0.72); mateAhead(PM, st, p, PQ, old, 0, first ? 2 : 1);
  let best = { t: 0, gap: Infinity, x: 0 };
  for (let i = 0; i <= steps; i++) {
    const x = PM[i * 2] - PQ[i * 2], gap = Math.hypot(x, PM[i * 2 + 1] - PQ[i * 2 + 1]);
    if (gap < best.gap) best = { t: st.t + i * H, gap, x };
  }
  const edge = best.t > st.t + (steps - 0.5) * H;
  steps = N;
  // Right-handers show the ball on their right; on a boot, on the side they boot away from.
  const usual = d.boot && s.bootSide ? -Math.sign(s.bootSide) : 1;
  best.side = best.x * usual < -BEND ? -usual : usual;
  // A snap that times its own fake (s.mesh) may also bring a back across
  // from beside the quarterback.
  const M2 = s.mesh && s.mesh.kind === "fake" && Number.isFinite(s.mesh.t) ? s.mesh : null;
  // In the shaped pocket a blocking back beside him only steps up to set.
  const sets = !!mate.block && !!s.pocket;
  const across = !!M2 && !sets && mate.home.y >= s.qbStart.y - 1 && Math.abs(mate.home.x - s.qbStart.x) > 0.8 && best.gap < Math.abs(mate.home.x - s.qbStart.x) - 0.15 && best.t > ((s.clock && s.clock.snap) || 0.3) + 0.25 && best.t < M2.t + 0.6;
  if (across) best.side = Math.sign(mate.home.x - s.qbStart.x);
  // A back drifting out the way he boots is not one to fake to.
  const astray = timed(s) && !!d.boot && !!s.bootSide && best.side !== usual && !!s.pocket;
  best.astray = astray;
  best.ok = !edge && !astray && best.gap <= within(s) && best.t <= d.setTime - spare(s) && best.t > 0.4 && (mate.home.y < s.qbStart.y - 1 || across);
  return best;
}
// On the measured clock the fake is met a little wider and later.
const timed = (s) => !!s.mesh && s.mesh.kind === "fake";
const within = (s) => (timed(s) ? WITHIN + 0.3 : WITHIN), spare = (s) => (timed(s) ? SPARE - 0.15 : SPARE);
// `ctx`, when given, lets a live frame settle the plan as the back comes.
export function fakePlan(s, ctx = null) {
  const mate = fakeMate(s), d = s && s.drop;
  if (!mate || !mate.home || !s.qbStart || !s.dropTarget || !d.setTime || d.mesh) return null;
  let K = PLANS.get(s.offense);
  const live = !!ctx && !ctx.replay && !s.tape && s.phase === "live" && !ctx.huddle;
  const laid = laidFake(s);
  if (laid && laid.id === mate.id) {
    // Settled by the simulation. `side` is where he comes from on a crossing.
    if (!K || !K.laid) PLANS.set(s.offense, (K = { live: true, at: 0, sure: true, laid: true, plan: { id: mate.id, t: laid.t, side: laid.cross ? -laid.side : laid.side } }));
    return K.plan;
  }
  if (K && live && K.live && s.t < K.at - 0.05) K = null;
  if (!live) {
    if (!K) PLANS.set(s.offense, (K = made(mate, foresee(s, mate, true, true), false, 0)));
    return K.plan;
  }
  if (K && K.live && (K.sure || s.t === K.at || (s.physics === 2 && s.t - K.at < 0.05))) return K.plan;
  const was = unseen; unseen = ctx.unseen || null;
  const f = foresee(s, mate, false, false);
  unseen = was;
  if (!K || !K.live) { PLANS.set(s.offense, (K = made(mate, f, true, s.t))); K.sure = !K.plan || s.t > 0.5 + ((s.clock && s.clock.shift) || 0); }
  else {
    K.at = s.t;
    const ok = !f.astray && f.gap <= within(s) + 0.2 && f.t <= d.setTime - spare(s) + 0.1;
    K.plan = ok ? { id: mate.id, t: f.t, side: f.side } : null;
  }
  K.sure = K.sure || !K.plan || K.plan.t - s.t <= SURE;
  return K.plan;
}
const made = (mate, f, live, at) => ({ live, at, sure: !live, plan: f.ok ? { id: mate.id, t: f.t, side: f.side } : null });

// How far to the side (nx, ny) he must be for the point (x, y), taken from
// the quarterback, to clear a circle of `room`.
function need(x, y, nx, ny, room) {
  const a = y * nx - x * ny;
  return a >= room || a <= -room ? 0 : Math.max(0, Math.sqrt(room * room - a * a) - (x * nx + y * ny));
}
// Closest approach over the look-ahead, also between its steps.
const C = { t: 0, d: 0, x: 0, y: 0, i: 0 };
function nearest(R) {
  C.i = 0; C.t = 0; C.x = R[0]; C.y = R[1]; C.d = Math.hypot(R[0], R[1]);
  for (let i = 0; i < N; i++) {
    const x = R[i * 2], y = R[i * 2 + 1], dx = R[i * 2 + 2] - x, dy = R[i * 2 + 3] - y, l = dx * dx + dy * dy;
    const f = l > 1e-9 ? clamp(-(x * dx + y * dy) / l, 0, 1) : 0, d = Math.hypot(x + dx * f, y + dy * f);
    if (d < C.d - 1e-6) { C.d = d; C.t = (i + f) * H; C.i = i + (f > 0.5); C.x = x + dx * f; C.y = y + dy * f; }
  }
  return C;
}
// The whole way out that side (`full`) or how much of it is due now.
function due(R, nx, ny, room, scale, full = false) {
  let g = 0;
  for (let i = 0; i <= N * 2; i++) {
    const k = (i >> 1) * 2, j = Math.min(N * 2, k + 2), f = (i & 1) / 2, n = need(lerp(R[k], R[j], f), lerp(R[k + 1], R[j + 1], f), nx, ny, room);
    if (n > 0) g = Math.max(g, full ? n : n - OPENS * scale * Math.max(0, (i / 2) * H - EARLY));
  }
  return g;
}
// Room kept between him and anyone else.
const gapTo = (o, scale) => (WIDE.has(o.p.pos) ? 0.85 : 0.68) * scale;
// What others standing where he would go cost that side, going by and
// coming back after.
function crowd(list, men, it, qb, t, ox, oy, scale) {
  let c = 0;
  for (let j = -1; j <= 2; j++) {
    const i = Math.round((t + j * 0.12) / H);
    if (i < 0 || i > N + 5) continue;
    const u = Math.min(N, i) * 2, w = j > 0 ? 1 - j * 0.2 : 1;
    const past = Math.max(0, i - N), x = M[u] + (M[u] - M[u - 2]) * past + ox * w, y = M[u + 1] + (M[u + 1] - M[u - 1]) * past + oy * w;
    for (const o of list) {
      if (o === it || o === qb || Math.abs(o.x - x) > 9 || Math.abs(o.y - y) > 9) continue;
      const e = o.avoid ? null : men.get(o.p.id), room = gapTo(o, scale) + 0.25 * scale, h = Math.min(0.5, i * H);
      const d = Math.hypot(o.x + (o.p.vx || 0) * h + (e ? e.nx * e.x : 0) - x, o.y + (o.p.vy || 0) * h + (e ? e.ny * e.x : 0) - y);
      if (d < room) c += (room - d) * (WIDE.has(o.p.pos) ? 1 : 0.6);
    }
  }
  return c;
}

// How far that way he goes on after passing, or means to.
function heading(p, nx, ny) {
  const h = (R[N * 2] - C.x) * nx + (R[N * 2 + 1] - C.y) * ny, r = p.route, w = r && r.pts && !r.block && !r.vsMan ? r.pts[r.pts.length - 1] : null;
  return Math.abs(h) > 0.25 || !w ? h : (w.x - Q[N * 2]) * nx + (w.y - Q[N * 2 + 1]) * ny;
}

// Sets the side (e.nx, e.ny) he goes round on. R is the simulated way past,
// (gx, gy) what the game's own spacing has moved him.
function choose(e, men, list, it, qb, gx, gy, room, scale, measured = false) {
  const { i, t, x, y } = nearest(R), a = Math.max(0, i - 3), b = Math.min(N, i + 3);
  const fx = R[b * 2] - R[a * 2], fy = R[b * 2 + 1] - R[a * 2 + 1], fl = Math.hypot(fx, fy), gl = Math.hypot(gx, gy), c = Math.hypot(x, y);
  let nx, ny, k;
  if (fl / ((b - a) * H) > 1) {
    nx = -fy / fl; ny = fx / fl;
    const gave = gx * nx + gy * ny, off = x * nx + y * ny;
    // A little room given against the way he clearly passes is no choice
    // of side: following it would take him across the quarterback.
    const astray = measured && Math.abs(gave) >= GIVEN * scale && -(off + gave) * Math.sign(gave) > ASTRAY * scale;
    if (astray) { k = Math.sign(off); e.own = true; }
    else if (Math.abs(gave) >= GIVEN * scale) k = Math.sign(gave); // where the game has sent him
    else if (Math.abs(off) >= TIE * scale) k = Math.sign(off); // the shorter way, as any parting would take
    else {
      // Nearly dead on: the clearer way, or the way he is headed after.
      const lean = Math.abs(off) >= 0.02 * scale ? Math.sign(off) : 0, then = heading(it.p, nx, ny), want = Math.abs(then) > 0.25 ? Math.sign(then) : lean;
      const cost = (m) => { const g = Math.min(FAR * scale, due(R, nx * m, ny * m, room, scale, true)); return (g * g) / scale + crowd(list, men, it, qb, t, nx * m * g, ny * m * g, scale) - (m === want ? 0.15 * scale : 0); };
      const d = cost(1) - cost(-1);
      k = d ? -Math.sign(d) : nx + 0.1 * ny >= 0 ? 1 : -1;
    }
    // Round the side the ball is offered on.
    if (e.fake && Math.abs(nx) > 0.3 && (e.laid || -(x * nx + y * ny) * Math.sign(nx * e.side) < (BEND + 0.35) * scale)) k = Math.sign(nx * e.side);
  } else if (e.laid) { nx = e.side; ny = 0; k = 1; }
  else if (gl >= GIVEN * scale) { nx = gx / gl; ny = gy / gl; k = 1; }
  else if (c > TIE * scale) { nx = x / c; ny = y / c; k = 1; }
  else { nx = 1; ny = 0; k = crowd(list, men, it, qb, t, room, 0, scale) > crowd(list, men, it, qb, t, -room, 0, scale) ? -1 : 1; }
  e.nx = nx * k; e.ny = ny * k;
}

// How far out he may be now (LANE.now) and AHEAD seconds on (LANE.then)
// and still come in at `rate` before he reaches a teammate standing past
// step `from`. Infinity when `all` yards out clears everyone there.
const LANE = { now: Infinity, then: Infinity };
function lane(list, men, it, qb, e, got, all, from, rate, scale) {
  LANE.now = LANE.then = Infinity;
  const x0 = e.nx * (e.against - got) - e.tx, y0 = e.ny * (e.against - got) - e.ty;
  for (const o of list) {
    if (o === it || o === qb || o.p.side !== "O" || Math.abs(o.x - it.x) > 8 * scale || Math.abs(o.y - it.y) > 8 * scale) continue;
    const m = o.avoid ? null : men.get(o.p.id), bx = o.x - it.x + (m ? m.nx * m.x : 0) + x0, by = o.y - it.y + (m ? m.ny * m.x : 0) + y0;
    const want = (WIDE.has(o.p.pos) ? CLEAR : CLEAR * 0.85) * scale, vx = o.p.vx || 0, vy = o.p.vy || 0;
    for (let i = from; i <= Math.min(N, from + 12); i++) {
      const t = i * H, h = 0.4 * (1 - Math.exp(-t / 0.4)), ox = bx + vx * h - M[i * 2] + M[0], oy = by + vy * h - M[i * 2 + 1] + M[1];
      // No more room is asked for than his own way has.
      const gap = Math.min(want, Math.hypot(ox - e.nx * got, oy - e.ny * got) - 0.03 * scale);
      if (gap <= 0 || Math.hypot(ox - e.nx * all, oy - e.ny * all) >= gap) continue;
      const along = ox * e.nx + oy * e.ny, across = oy * e.nx - ox * e.ny;
      const most = Math.max(got, along - Math.sqrt(Math.max(0, gap * gap - across * across)));
      LANE.now = Math.min(LANE.now, most + rate * Math.max(0, t - LAG));
      LANE.then = Math.min(LANE.then, most + rate * Math.max(0, t - LAG - AHEAD));
    }
  }
  return LANE;
}
// The least he may be out `ahead` seconds from now to clear the
// quarterback, going half by the way foreseen and half by how they move.
// Enlarged figures take longer to pass and are given a little more.
function guard(e, got, rvx, rvy, ahead, scale) {
  const room = (GUARD + 0.06 * Math.max(0, scale - 1)) * scale;
  let g = 0;
  for (let i = 0; i <= 12; i++) {
    const t = ahead + i * 0.025, u = t / H, a = Math.floor(u) * 2, w = u - Math.floor(u), k = 0.5 * (1 - t / 0.4);
    const x = lerp(R[a], R[a + 2], w) + got * e.nx, y = lerp(R[a + 1], R[a + 3], w) + got * e.ny;
    const n = need(lerp(x, D[0] + rvx * t, k), lerp(y, D[1] + rvy * t, k), e.nx, e.ny, room);
    if (n > 0) g = Math.max(g, n + got);
  }
  return g;
}
// Brings e.x in after a `to` that is itself coming in at `ff`.
function tuckIn(e, to, ff, most, grip, dt) {
  const n = Math.ceil(dt * 60 - 1e-6), h = dt / n, m = grip * h;
  for (let i = 0; i < n; i++) {
    const w = Math.max(clamp(ff + (to - e.x) * 20, -most, 0), -Math.sqrt(2 * grip * e.x));
    e.v += clamp(w - e.v, -m, m);
    e.x += e.v * h;
    if (e.x <= 0) { e.x = 0; e.v = 0; }
  }
}

// Speed at which he can still pull up gently in `l` yards.
const stopping = (l, grip) => Math.min(l * 10, Math.sqrt(grip * l));
// Eases e.x after `to` without sudden starts or stops or running past it.
function follow(e, to, most, grip, dt) {
  const n = Math.ceil(dt * 60 - 1e-6), h = dt / n;
  for (let i = 0; i < n; i++) {
    const d = to - e.x, w = Math.sign(d) * Math.min(most, stopping(Math.abs(d), grip)), m = grip * (d * e.v <= 0 || Math.abs(w) < Math.abs(e.v) ? 1.5 : 1) * h;
    e.v += clamp(w - e.v, -m, m);
    const next = e.x + e.v * h;
    if ((d * (to - next) <= 0 && Math.abs(e.v) <= 2 * m) || next < 0) { e.x = next < 0 ? 0 : to; e.v = 0; }
    else e.x = next;
  }
}

function busyWith(it, s, old) {
  const p = it.p, q = it.pose, b = s.ball || {};
  if (onPurpose(p, s) || it.fixed || it.v || BUSY.has(q.kind) || q.engaged || q.handTarget || q.beaten || (q.freed && q.freed.by)) return true;
  if (s.phase === "live" && s.throwQueue && s.throwQueue.id === p.id) return true;
  if (s.phase === "air" && (b.targetId === p.id || (s.throwInfo && s.throwInfo.targetId === p.id))) return true;
  if (old) return false;
  if (p.contact || (p.screenBlock && p.screenBlock.engaged)) return true;
  // About to take on the rusher he is picking up.
  const man = p.block && p.status === "blocking" && p.block.rusherId && s.byId[p.block.rusherId];
  return !!man && !hidden(man) && (s.phase === "live" || (man.rush && man.rush.phase === "engaged")) && Math.hypot(man.x - p.x, man.y - p.y) < (p.block.engaged ? 3 : 1.8);
}

function place(it, ctx, x, y, vx, vy) {
  if (!x && !y) return;
  const s = ctx.state, dead = s.phase === "dead", slow = !dead ? 1 : ctx.replay ? 0 : Math.max(0, 1 - (ctx.deadFor || 0) * 2.2);
  it.x += x; it.y += y; it.avoid = [x, y, vx, vy];
  const v = (dead && it.v) || it.joltV || [(it.p.vx || 0) * slow, (it.p.vy || 0) * slow], w = [v[0] + vx, v[1] + vy];
  // Past the whistle the game may be walking him already.
  if (dead && it.v) it.v = w; else it.joltV = w;
}

// What was shown live, for tapes of the same play to show again: each
// man's side [nx, ny], how far out he was and how fast he was going.
const NONE = new Map();
function recall(F, t) {
  let lo = 0, hi = F.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (F[m].t <= t + 1e-6) lo = m; else hi = m - 1; }
  const a = F[lo], b = F[lo + 1];
  if (!b || t <= a.t + 1e-6) return a.men;
  const u = (t - a.t) / (b.t - a.t), out = new Map();
  for (const id of new Set([...a.men.keys(), ...b.men.keys()])) {
    let x = a.men.get(id), y = b.men.get(id);
    if (x && y && (x[0] !== y[0] || x[1] !== y[1])) { out.set(id, u < 0.5 ? x : y); continue; }
    x ||= [y[0], y[1], 0, 0]; y ||= [x[0], x[1], 0, 0];
    out.set(id, [x[0], x[1], lerp(x[2], y[2], u), lerp(x[3], y[3], u)]);
  }
  return out;
}
const entry = () => ({ nx: 0, ny: 0, x: 0, v: 0, w: 0, got: 0, against: 0, tx: 0, ty: 0, on: false, fake: false, left: false, tuck: false, cut: false });

const copy = (M) => new Map([...M].map(([id, e]) => [id, { ...e }]));
const ONSET = 0.1; // seconds into a tape that still count as playing it from the snap
const JOIN = 0.1; // how far past where its record stopped it may be carried on

// Returns update(list, ctx, scale, wall, cut), called once a frame after
// the game's own spacing. With `ctx.keepsTape`, a tape of a play never
// shown live from outside keeps what its first playing from the snap
// showed, so that every later look at those moments agrees. Only real
// playback adds to that: a held tape (`tapeHeld`) dragged on adds nothing.
// A live record begun after part of the play was seen from inside is left
// out there too, so the tape keeps its own from the snap.
export function createAvoid() {
  const men = new Map(), seen = new Map(), tapes = [];
  let of = null, mode = "";
  let laying = null; // the tape's own record being added to
  let cued = false; // opened held at the snap, to be kept once it plays
  // The play first seen live from inside, and when. Told by that and not
  // by the clock, so a slow first frame from outside still counts.
  let inside = null, insideAt = 0;
  const recOf = (o) => tapes.find((r) => r.of === o);
  const reset = () => { men.clear(); seen.clear(); };
  function update(list, ctx, scale, wall, cut) {
    const s = ctx.state, live = !ctx.replay && !s.tape, lead = playLead(ctx), now = (s.t || 0) + lead;
    let dt = Math.min(0.1, animDt(ctx, wall) || 0);
    const how = s.tape ? "tape" : ctx.replay ? "replay" : "live";
    if (live && s.offense) {
      if (inside === s.offense && (s.phase === "presnap" || now < insideAt - 0.05)) inside = null;
      if (ctx.eyes != null && !ctx.huddle && inside !== s.offense && s.phase !== "presnap" && s.phase !== "dead") { inside = s.offense; insideAt = now; }
    }
    if (!s.qb || !s.offense || ctx.eyes != null || ctx.huddle) { reset(); of = null; laying = null; cued = false; return; }
    // Solid bodies go round him in the simulation. The fake is still settled.
    if (solidDrawn(s)) {
      if (men.size || seen.size) reset();
      if (s.phase !== "dead" && fakeMate(s) && !(s.free && scrambling(s))) fakePlan(s, ctx);
      return;
    }
    if (s.phase === "presnap") { reset(); of = s.offense; mode = how; laying = null; cued = false; return; }
    const dead = s.phase === "dead";
    let fresh = !!cut || of !== s.offense || how !== mode;
    if (fresh) reset();
    of = s.offense; mode = how;
    if (dead && live) { const r = recOf(s.offense); if (r && !r.tail && !cut && s.t - r.end < 0.1) r.whole = true; }
    const held = !!s.tape && !!s.tapeHeld;
    if (fresh || (held && dt > 0)) cued = false;
    if (laying && (fresh || held || laying.scale !== scale || now < laying.end - 1e-6)) laying = null;
    if (dead && cut) return;
    let qb = null;
    for (const it of list) if (it.p.id === s.qb.id) { qb = it; break; }
    const qx = qb ? qb.x - aheadX(qb.p, lead) : 0, qy = qb ? qb.y - aheadY(qb.p, lead) : 0;
    const far = FAR * scale, show = (it, e) => place(it, ctx, e.nx * e.x, e.ny * e.x, e.nx * e.w, e.ny * e.w);

    let rec = s.tape ? recOf(s.offense) : null;
    if (rec && ((rec.tail && rec.scale !== scale) || (rec.late && ctx.keepsTape))) { tapes.splice(tapes.indexOf(rec), 1); rec = null; }
    if (held) {
      if (ctx.keepsTape && !rec && fresh && !dead && qb && now <= ONSET) cued = true;
    } else if (s.tape && ctx.keepsTape && !laying && !dead && qb) {
      const begins = fresh ? now <= ONSET : cued;
      cued = false;
      if (!rec && begins) {
        tapes.unshift((rec = laying = { of: s.offense, at: [], start: now, end: -1, idle: -1, whole: false, scale, tail: null }));
        if (tapes.length > 3) tapes.pop();
      } else if (rec && rec.tail && now > rec.end + 1e-6 && now - rec.end <= JOIN + 1e-3) {
        // Played on past where it stopped: carry on from there.
        reset();
        for (const [id, e] of copy(rec.tail.men)) men.set(id, e);
        for (const [id, g] of copy(rec.tail.seen)) seen.set(id, g);
        laying = rec; fresh = false; dt = Math.min(0.1, now - rec.end);
      }
    }
    if (rec && !laying && !dead && qb && rec.scale === scale && now >= rec.start - 0.02 && now <= rec.end + (rec.whole ? 0.1 : 0.02)) {
      reset();
      if (!rec.at.length || now < rec.at[0].t - 0.02) return;
      const shown = recall(rec.at, now);
      if (shown.size) for (const it of list) {
        const o = shown.get(it.p.id);
        if (!o || !o[2]) continue;
        const e = entry(); [e.nx, e.ny, e.x, e.w] = o; e.v = e.w; e.left = true;
        men.set(it.p.id, e); show(it, e);
      }
      return;
    }
    const open = !!qb && !dead && qb.pose.kind !== "down";
    if (!open && !men.size) { if (live && !dead) keep(s, now, scale); else if (laying && !dead) lay(now); return; }
    if (!fresh && dt <= 0) { for (const it of list) { const e = men.get(it.p.id); if (e) show(it, e); } return; }
    const mate = fakeMate(s), plan = mate && open && !(s.free && scrambling(s)) ? fakePlan(s, ctx) : null;
    let looked = false;
    for (const it of list) {
      const p = it.p;
      if (p.side !== "O" || p.pos === "OL" || p.pos === "QB" || it === qb) continue;
      let e = men.get(p.id);
      if (!e && (!open || MESH.has(p.routeKey) || (s.mesh && s.mesh.rb === p.id && onPurpose(p, s)) || Math.abs(it.x - qb.x) > 12 || Math.abs(it.y - qb.y) > 12)) { if (seen.size) seen.delete(p.id); continue; }
      // A back on a path laid for the fake is kept clear by the simulation.
      const laid = mate && p === mate && s.mesh ? laidFake(s) : null;
      const busy = !open || busyWith(it, s, !live) || !!(e && (e.left || e.yields)) || (!!laid && laid.id === p.id && s.t < laidTill(s, laid) + 0.2);
      let to = 0, tight = false, brisk = 0, ff = 0;
      const was = e ? e.x : 0;
      if (!busy) {
        // Gain in speed since the last frame.
        const sp = Math.hypot(p.vx || 0, p.vy || 0); let g = seen.get(p.id);
        if (!g) seen.set(p.id, (g = { sp, g: 0 }));
        else if (dt > 0) { g.g += (clamp((sp - g.sp) / dt, -9, 9) - g.g) * damp(0.06, dt); g.sp = sp; }
        if (!looked) { qbAhead(Q, s, !live); looked = true; }
        mateAhead(M, s, p, Q, !live, g.g);
        const gx = it.x - aheadX(p, lead) - qx, gy = it.y - aheadY(p, lead) - qy;
        rel(M, R, 0, 0); rel(M, D, gx, gy);
        if (!e) {
          const c = nearest(D), t = c.t, near = Math.min(c.d, nearest(R).d);
          // On a path the simulation laid for the fake he keeps its side.
          const laid = s.playAction && !leftFake(s) ? laidSide(s, p) : 0;
          const fake = !!laid || (!!plan && p.id === plan.id && (s.phase === "live" || s.phase === "air") && fakeAt(s, s.t + t)), room = (fake ? FAKE_ROOM : ROOM) * scale;
          if (near >= room) continue;
          // Kept clear by the simulation on a side of its own choosing.
          // Should he come too close all the same, he is moved straight out.
          const by = !fake && room < POCKET.byQb + 0.2 && goesBy(s, p, !live), d0 = Math.hypot(D[0], D[1]);
          if (by && (d0 > 0.65 || d0 < 0.2)) continue;
          const settles = fake && live && !laid;
          if (settles && t > 0.5 && !PLANS.get(s.offense).sure) continue;
          e = entry(); e.fake = fake; if (fake) e.side = laid || plan.side; if (laid) e.laid = true;
          if (by) { e.nx = D[0] / d0; e.ny = D[1] / d0; e.own = e.by = true; }
          else choose(e, men, list, it, qb, gx, gy, room, scale, s.physics === 2 && !fake);
          // The side is settled only once it is time to move.
          if (due(R, e.nx, e.ny, room, scale) <= 0 && due(D, e.nx, e.ny, room, scale) <= 0) continue;
          const gave = gx * e.nx + gy * e.ny;
          // Gone the other way after all: he shows the ball there.
          if (settles && e.nx * plan.side < 0 && Math.abs(e.nx) > 0.3) PLANS.get(s.offense).plan = { ...plan, side: -plan.side };
          if (settles) PLANS.get(s.offense).sure = true;
          Object.assign(e, { on: true, got: Math.max(0, gave), against: Math.max(0, -gave), tx: gx - gave * e.nx, ty: gy - gave * e.ny }); men.set(p.id, e);
        }
        // The game has since chosen the other way round: go with it.
        if (e.on && !e.own && gx * e.nx + gy * e.ny < -YIELD * scale && Math.hypot(D[0], D[1]) > ROOM * scale) { e.on = false; e.yields = true; }
        // Set out before the throw, and the simulation now takes him round.
        if (e.on && !e.fake && !e.by && s.phase === "air" && ROOM * scale < POCKET.byQb + 0.2 && Math.hypot(D[0], D[1]) > ROOM && goesBy(s, p, !live)) { e.on = false; e.yields = true; }
        if (e.on) {
          // How far the game has moved him that way. The rest of what it
          // moved him is taken gently, as its nudges can be abrupt.
          const room = (e.fake ? FAKE_ROOM : ROOM) * scale, gave = gx * e.nx + gy * e.ny, k = fresh ? 1 : damp(0.05, dt), got = Math.max(0, gave);
          e.tx += (gx - gave * e.nx - e.tx) * k; e.ty += (gy - gave * e.ny - e.ty) * k; e.against += (Math.max(0, -gave) - e.against) * k;
          rel(M, R, e.tx - e.against * e.nx, e.ty - e.against * e.ny);
          let all = Math.min(got + far, due(R, e.nx, e.ny, room, scale));
          // Gives a little of it up, or comes back sooner after, where it
          // would take him into someone else.
          const least = Math.max(got, due(R, e.nx, e.ny, (e.fake ? FAKE_ROOM : FLOOR) * scale, scale));
          for (const o of list) {
            if (o === it || o === qb || Math.abs(o.x - it.x) > 4 * scale || Math.abs(o.y - it.y) > 4 * scale) continue;
            const m = o.avoid ? null : men.get(o.p.id), bx = o.x - it.x + (m ? m.nx * m.x : 0), by = o.y - it.y + (m ? m.ny * m.x : 0);
            for (let j = 0; j <= 4; j += 2) {
              const ox = bx + (o.p.vx || 0) * j * H - M[j * 2] + M[0], oy = by + (o.p.vy || 0) * j * H - M[j * 2 + 1] + M[1], gap = Math.min(gapTo(o, scale), Math.hypot(ox, oy)) - 1e-3;
              const hits = (l) => Math.hypot(ox - e.nx * l, oy - e.ny * l) < gap;
              while (all > least && hits(all - got)) all = Math.max(least, all - 0.05 * scale);
              if (!tight && e.x > 0.05 * scale && hits(e.x)) tight = true;
            }
          }
          // A teammate just past the quarterback: once level with him he
          // cuts back in behind, as close as the quarterback allows.
          if (e.tuck || sp > 3) {
            const rvx = (p.vx || 0) - (s.qb.vx || 0), rvy = (p.vy || 0) - (s.qb.vy || 0), r2 = rvx * rvx + rvy * rvy, tc = r2 > 1 ? -(D[0] * rvx + D[1] * rvy) / r2 : 9;
            const rate = clamp(sp * 0.7, QUICK, TUCK) * scale;
            if (e.cut && tc > 0.3) e.tuck = e.cut = false;
            const full = Math.min(got + far, Math.max(e.x + got, due(R, e.nx, e.ny, room, scale, true)));
            if (e.tuck || full > got + 0.1 * scale) {
              const L = lane(list, men, it, qb, e, got, full, nearest(R).i, rate * 0.8, scale);
              if (L.now < Infinity) e.tuck = true;
              if (e.tuck && tc < 0.035 - dt) e.cut = true;
              const most = e.cut ? Math.max(guard(e, got, rvx, rvy, 0, scale), L.now) : Infinity;
              if (most < all || most < e.x + got) {
                all = Math.min(all, most); brisk = rate;
                ff = Math.min(0, (Math.max(guard(e, got, rvx, rvy, AHEAD, scale), L.then) - most) / AHEAD);
              }
            }
          }
          // The whole move, the game's share with this, is what is eased,
          // so a push from the game comes straight off and never adds up.
          const d = got - e.got; let whole = e.x + e.got;
          if (d < 0) whole = Math.max(e.x + got, Math.min(whole + Math.min(0, d + 8 * scale * dt), all));
          e.got = got; e.x = Math.max(0, whole - got); to = clamp(all - got, 0, far);
          if (!e.x && !to) e.v = 0;
          else if (d && !brisk && (to - e.x) * e.v >= 0) e.v = Math.sign(e.v) * Math.min(Math.abs(e.v), stopping(Math.abs(to - e.x), GRIP * scale));
          // Round him: done once well apart with nothing left to give.
          if (!to && e.x < 0.01 * scale && Math.hypot(D[0], D[1]) > 2 * room && nearest(D).d >= room) { men.delete(p.id); continue; }
        }
      } else if (e) e.on = false;
      if (!e) continue;
      if (fresh) { e.x = to; e.v = e.w = 0; }
      else {
        const hurries = (busy && open) || (tight && to < e.x);
        const give = e.yields && open ? 2 : 1;
        if (brisk && (to < e.x || (ff < 0 && to - e.x < 0.05 * scale))) tuckIn(e, to, ff, brisk, TGRIP * scale, dt);
        else follow(e, to, (to > e.x ? OUT : hurries ? QUICK : BACK) * scale * give, GRIP * scale * (hurries ? 1.4 : 1) * give, dt);
        // Legs follow what was netted only where the game's legs had it.
        e.w = it.joltV && e.on ? clamp((e.x - was) / dt, -2 * OUT * scale, 2 * OUT * scale) : e.v;
      }
      if (!e.on && e.x < 0.005 * scale) { men.delete(p.id); continue; }
      show(it, e);
    }
    if (live && !dead) keep(s, now, scale);
    else if (laying && !dead) lay(now);
  }
  function lay(t) {
    if (t <= laying.end + 1e-6) return;
    note(laying, t);
    laying.tail = { men: copy(men), seen: copy(seen) };
  }
  function keep(s, t, scale) {
    let rec = recOf(s.offense);
    if (rec && (rec.tail || t < rec.end - 0.05 || rec.scale !== scale)) { tapes.splice(tapes.indexOf(rec), 1); rec = null; }
    if (!rec) { tapes.unshift((rec = { of: s.offense, at: [], start: t, end: -1, idle: -1, whole: false, scale, late: inside === s.offense })); if (tapes.length > 3) tapes.pop(); }
    if (t <= rec.end + 1e-6) return;
    note(rec, t);
  }
  function note(rec, t) {
    rec.end = t;
    let shown = null;
    for (const [id, e] of men) if (e.x > 0) (shown ||= new Map()).set(id, [e.nx, e.ny, e.x, e.w]);
    if (!shown && (!rec.at.length || rec.idle >= 0)) { rec.idle = t; return; }
    if (rec.idle >= 0 && rec.idle < t) rec.at.push({ t: rec.idle, men: NONE });
    rec.idle = shown ? -1 : t;
    rec.at.push({ t, men: shown || NONE });
  }
  return (list, ctx, ...rest) => { DRAWN.set(ctx, list); unseen = ctx.unseen || null; try { update(list, ctx, ...rest); } finally { unseen = null; } };
}
