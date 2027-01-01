// How a free pass rusher carries himself on top of locomotion's stride.
// layers/trench.js calls this and lays the result over his pose with
// trench/shape.js.
//
// He drives out of his stance low, then opens into a running stride. A
// speed rusher on the edge dips his inside shoulder and leans his whole
// body into the bend, working a blocker's hand with one arm. An inside or
// power rusher comes square, both hands loaded. Just free of a block he
// rips through and bursts toward the quarterback, squaring up to him. In
// the last strides he gathers: pads down, arms open to wrap. Once the
// ball is gone he rises and eases off.
import { clamp, lerp, smooth, wrap, spring, damp } from "../../locomotion/math.js";
import { createKin, trackKin, breakdownAt, tackleAt } from "../../sim-read.js";
import { wonAt, heldAt, looseAt, beatenOf, moveOf, isEdge } from "./read.js";

const S = () => ({ x: 0, v: 0 });
const go = (sp, goal, half, dt, fresh) => {
  if (fresh) { sp.x = goal; sp.v = 0; return goal; }
  return spring(sp, goal, half, dt);
};
const up = (sp, goal, a, b, dt, fresh) => go(sp, goal, goal > sp.x ? a : b, dt, fresh);

// What every rusher shares this frame: where the quarterback is drawn.
export const createField = () => ({ seen: false, x: 0, y: 0, vx: 0, vy: 0, t: 0, hit: null });
export function readField(W, s, t) {
  W.seen = false; W.vx = W.vy = 0; W.t = t; W.hit = tackleAt(s, t);
}
export function seeQb(W, x, y, vx, vy) { W.seen = true; W.x = x; W.y = y; W.vx = vx; W.vy = vy; }

// Whether the tackle under way has him.
export function tackling(W, id) {
  const T = W.hit;
  if (!T) return false;
  if (T.by === id) return true;
  const H = T.helpers;
  if (H) for (let i = 0; i < H.length; i++) if (H[i] && H[i].id === id && !(H[i].t > W.t)) return true;
  return false;
}

export function createRush(p, s) {
  const edge = isEdge(p, s);
  return {
    edge, kin: createKin(), won: -1, shown: -1, beat: null, held: false, loose: false, legs: 0.05, side: 1, ripSide: 1, near: 1,
    // Eased shares of each part of the rush.
    drive: S(), bend: S(), curve: S(), burst: S(), rip: S(), gather: S(), wrap: S(), spent: S(), load: S(), work: S(), flat: S(),
    lead: S(), low: S(),
    // What trench.js lays on.
    lean: 0, keep: 0, sink: 0, guard: 0, punch: 0, high: 0, bank: 0, tilt: 0, hug: 0, aim: 0, look: 0, pump: 0, wide: 0, rock: 1, twist: 1, urge: 0.8,
    arm: new Float64Array(8),
    // The nearest blocker in his way, in rig yards, filled by trench.js.
    foe: false, fx: 0, fy: 0, fd: 9, fhit: 0,
    // The man he beat.
    bx: 0, by: 0, bd: 9,
    // The quarterback from him.
    qd: 99, qx: 0, qy: 0, closing: 0, eta: 9, on: false,
  };
}

export function resetRush(R) { R.won = R.shown = -1; R.beat = null; R.held = false; R.kin.seen = false; }

// Follows when he came free, every frame he is in play.
export function trackRush(R, m, s, W, dt, cut, ctx) {
  const p = m.it.p, q = m.it.pose, r = p.rush, I = m.intent;
  if (cut) resetRush(R);
  trackKin(R.kin, p, s, I.vx, I.vy, dt, cut, ctx);
  if (!r) return;
  R.loose = looseAt(s, p, W.t);
  const held = heldAt(s, p, W.t);
  if (held) { R.won = R.shown = -1; R.beat = null; R.held = true; return; }
  const at = wonAt(s, p, W.t);
  if (at >= 0) {
    if (R.won !== at) { R.won = R.shown = at; R.beat = beatenOf(s, p, W.t); }
  } else if (R.won < 0 && s.phase === "live" && !s.blocks) {
    const f = q.freed;
    if (f) {
      R.beat = f.beat;
      // Seen coming free, or found already past him.
      R.won = R.held ? W.t : f.by ? Math.max(0, W.t - 0.4) : Math.max(0, W.t - 3);
    } else if (R.held && r.phase === "free" && !s.tape && r.blockerId && r.engagedT >= r.winT) { R.won = W.t; R.beat = r.blockerId; }
    R.shown = R.won;
  }
  if (R.won > W.t + 0.05) { R.won = R.shown = -1; R.beat = null; }
  // While the block is still drawn holding him, his burst waits.
  if (R.won >= 0 && !cut && m.owned > 0 && !m.over && m.mix > 0.6 && m.took && m.took.kind === "block") R.shown = Math.max(R.shown, Math.min(R.won + 0.6, W.t - 0.15));
  R.held = false;
}

// Whether locomotion should keep his legs where the old figure had them.
export function keepsLegs(m, W) {
  const I = m.intent, q = m.it.pose;
  if (I.legs || I.kind !== "rush" || q.engaged || q.beaten || m.it.v || q.rise < 0.5 || !I.key.startsWith("held")) return false;
  const reach = !!I.partner && I.partner.role === "sackReach";
  if (I.partner && !reach) return false;
  if (W.hit && tackling(W, m.id)) return false;
  return I.why === "rush" || I.why === "shed" || (I.why === "contact" && reach);
}

// How much of a speed rusher he is: 1 runs the arc, 0 comes square.
function speedOf(R, p) {
  const mv = moveOf(p);
  if (mv === "power") return 0;
  if (mv === "inside") return R.edge ? 0.3 : 0.1;
  // Through a gap inside there is no arc to bend.
  if (!R.edge) return mv === "speed" ? 0.35 : mv === "swim" ? 0.2 : 0;
  return mv === "swim" ? 0.7 : 1;
}

function toQb(R, m, W, s) {
  const I = m.intent, k = m.frame.k;
  R.on = W.seen && s.phase === "live";
  // A rusher who has read the screen leaves the quarterback for the back.
  const sc = s.screen, r = m.it.p.rush;
  if (sc && r && r.readsScreen && sc.releasedAt != null && W.t > sc.releasedAt + 0.3) R.on = false;
  if (!W.seen) { R.qd = 99; R.closing = 0; R.eta = 9; return; }
  const dx = W.x - I.x, dy = W.y - I.y, d = Math.sqrt(dx * dx + dy * dy) || 1e-3;
  R.qx = dx / d; R.qy = dy / d; R.qd = d / k;
  const wx = I.vx - W.vx, wy = I.vy - W.vy;
  R.closing = (wx * R.qx + wy * R.qy) / k;
  R.eta = Math.max(0, R.qd - 1) / Math.max(R.closing, 2);
}

// Before locomotion steps: which way his hips go and how low they ride.
export function steerRush(R, m, inp, T, W, s, dt, fresh, w) {
  const I = m.intent, p = m.it.p, v = I.speed / m.frame.k;
  toQb(R, m, W, s);
  let lead = 0;
  if (R.on && w > 0) {
    const sp = speedOf(R, p);
    const free = R.won >= 0 || R.loose;
    const to = Math.atan2(R.qy, R.qx), dir = Math.atan2(I.vy, I.vx);
    // Running the arc his hips follow his path; coming inside, or clear
    // of his man, they square to the quarterback.
    const since = R.won >= 0 ? W.t - R.won : 9, clear = 1 - smooth(1, 2, since);
    const fast = lerp(smooth(2.2, 4, v), smooth(0.6, 1.8, v), clear);
    const square = Math.max(1 - sp, clear * 0.8, 1 - smooth(2.5, 4.5, R.qd));
    const goal = dir + clamp(wrap(to - dir), -0.7, 0.7) * lerp(0.3, 0.9, square);
    let share = fast * (free ? 1 : 0.6);
    // Running past him, he carries on his way.
    share *= 1 - smooth(0.9 + 0.4 * clear, 1.5 + 0.4 * clear, Math.abs(wrap(to - dir)));
    const off = wrap(goal - inp.face);
    // Where the game already has him about right, its own way stands.
    share *= smooth(0.08, 0.4, Math.abs(off));
    if (clear > 0 && Math.abs(wrap(to - inp.face)) < Math.abs(wrap(to - goal)) + 0.1) share *= 1 - clear;
    // The game may have him looking somewhere else altogether. Just out
    // of a block it is only slow to come round.
    share *= 1 - smooth(1.1 + 1.2 * clear, 1.7 + 1.1 * clear, Math.abs(off));
    const most = 0.8 + 0.6 * clear;
    lead = clamp(off, -most, most) * share * w;
    if (!m.cut && m.owned > 0 && !m.over && !(R.won >= 0 && m.took && m.took.kind === "block")) lead = 0;
  }
  T.lead = go(R.lead, lead, R.won >= 0 ? 0.08 : 0.1, dt, fresh);
  T.threat = R.urge;
  // The core's crouch gives way to his own.
  const low = go(R.low, R.legs, 0.1, dt, fresh);
  inp.sink = lerp(inp.sink, low, w);
}

// Fills R's carriage for this frame.
//   o: trench.js's state of him. head: world heading of his chest.
//   v: rig yards a second. fwd, move: 0..1. under: contact's reach-in.
export function carryRush(R, m, o, W, s, head, v, move, fwd, under, dt, fresh) {
  const I = m.intent, p = m.it.p, a = m.anim, k = m.frame.k, hv = o.heavy;
  toQb(R, m, W, s);
  const sp = speedOf(R, p), mv = moveOf(p), live = s.phase === "live";
  const spent = clamp(go(R.spent, live ? 0 : 1, 0.18, dt, fresh), 0, 1);
  const dir = v > 0.3 ? Math.atan2(I.vy, I.vx) : head;
  const to = W.seen ? Math.atan2(R.qy, R.qx) : head;
  const off = wrap(to - dir), rel = wrap(to - head);
  const facing = W.seen ? 1 - smooth(1.2, 2.1, Math.abs(rel)) : 0;
  const going = smooth(1.8, 3.8, v);

  // ---- Drive out of the stance, and whenever he picks up speed.
  const start = Number.isFinite(p.startAt) ? p.startAt : 0;
  const age = W.t - start;
  const acc = R.kin.accel / k;
  const early = 1 - smooth(0.45, 1.05, age);
  const drive = clamp(up(R.drive, Math.max(early, smooth(1.5, 5, acc) * (1 - smooth(5.5, 8, v)) * 0.8) * (1 - spent), 0.08, 0.2, dt, fresh), 0, 1);

  // ---- Just free of a block.
  const since = R.won >= 0 && live ? W.t - R.shown : 99;
  const burst = clamp(up(R.burst, 1 - smooth(0.4, 1.1, since), 0.06, 0.2, dt, fresh), 0, 1);
  const flat = clamp(go(R.flat, R.won >= 0 && live ? 1 : 0, 0.1, dt, fresh), 0, 1);
  let ripG = 0;
  if (since < 1.2 && R.bd < 3.5) {
    ripG = (1 - smooth(0.3, 0.75, since)) * (1 - smooth(2.2, 3.4, R.bd));
    if (R.rip.x < 0.1 || fresh) {
      const side = wrap(Math.atan2(R.by, R.bx) - head);
      R.ripSide = side >= 0 ? 1 : -1;
    }
  }
  const rip = clamp(up(R.rip, ripG, 0.06, 0.12, dt, fresh), 0, 1);

  // ---- Gathering to hit.
  let gG = 0, wG = 0;
  if (R.on && !W.hit) {
    const gains = smooth(0.3, 2, R.closing);
    const wx = I.vx - W.vx, wy = I.vy - W.vy, w2 = wx * wx + wy * wy, rx = R.qx * R.qd * k, ry = R.qy * R.qd * k;
    const tc = w2 > 1e-3 ? clamp((wx * rx + wy * ry) / w2, 0, 1.5) : 0;
    const meets = 1 - smooth(1.5, 3.5, Math.hypot(rx - wx * tc, ry - wy * tc) / k);
    const soon = (1 - smooth(0.4, 0.8, R.eta)) * gains * meets * (1 - smooth(5, 7.5, R.qd));
    // Close by, unless he has run past and is going away.
    const by = 1 - smooth(1, 3, -R.closing);
    gG = Math.max(soon, (1 - smooth(2, 3.4, R.qd)) * by);
    wG = Math.max((1 - smooth(0.3, 0.65, R.eta)) * gains * meets * (1 - smooth(4.5, 6.5, R.qd)), (1 - smooth(1.8, 3, R.qd)) * by);
    const B = s.breakdowns ? breakdownAt(s, p.id, W.t) : null;
    if (B) { gG = 1; wG = Math.max(wG, smooth(0, 0.2, W.t - B.t0)); }
    gG *= facing; wG *= facing;
  } else if (W.hit && tackling(W, p.id)) { gG = fresh ? 1 : R.gather.x; wG = fresh ? 1 : R.wrap.x; }
  const gather = clamp(up(R.gather, gG, 0.06, 0.15, dt, fresh), 0, 1);
  const hug = clamp(up(R.wrap, wG, 0.05, 0.14, dt, fresh), 0, 1);

  // ---- The bend round the edge.
  const rate = clamp(a.turnRate || 0, -5, 5);
  // How hard his path bends: from the turn of his hips and of his way.
  const lat = clamp(R.kin.lat / k / 7, -1, 1), spun = clamp(rate * v * 0.035, -1, 1);
  const curve = go(R.curve, (Math.abs(lat) > Math.abs(spun) ? lat : spun) * going, 0.1, dt, fresh);
  // Coming up the field from wide of the quarterback, inside is toward him.
  const wide = W.seen ? (R.qx * R.qd) : 0, upfield = v > 0.3 ? -I.vy / I.speed : 0;
  const inside = Math.sign(wide) || R.side, lane = smooth(1, 2.6, Math.abs(wide)) * smooth(0.3, 0.75, upfield);
  if (R.bend.x < 0.15 || fresh) {
    if (Math.abs(off) > 0.2) R.side = off > 0 ? 1 : -1;
    else if (lane > 0.3) R.side = inside;
    else if (Math.abs(curve) > 0.15) R.side = Math.sign(curve);
    else if (R.bd < 3.5 && burst > 0) R.side = R.ripSide;
    else R.side = Math.abs(off) > 0.05 ? Math.sign(off) : inside;
  }
  let bG = 0;
  if (R.on && sp > 0) {
    // His path runs past the quarterback and has to come round to him.
    const arc = smooth(0.15, 0.6, off * R.side) * (1 - smooth(1.6, 2.3, Math.abs(off)));
    const into = smooth(0.05, 0.5, curve * R.side);
    const depth = Number.isFinite(s.los) ? smooth(-1.5, 1, (s.los - I.y) / k) : 1;
    const near = 1 - smooth(9, 13, R.qd);
    bG = sp * going * near * Math.max(into * (0.55 + 0.45 * arc), arc * depth * 0.75);
    if (R.edge) {
      // Even on a straight rush from the edge he dips his inside shoulder,
      // from well before he crosses the line.
      const dip = (inside === R.side ? lane : 0) * smooth(0.3, 0.8, age) * (1 - smooth(1.6, 2.3, Math.abs(off)));
      bG = Math.max(bG, sp * smooth(1.5, 3.4, v) * (1 - smooth(10, 14, R.qd)) * dip * (R.loose || R.won >= 0 ? 0.5 : 0.45));
      // Clear of his man round the outside, he comes off the corner leaning in.
      if (R.won >= 0) bG = Math.max(bG, sp * burst * smooth(0.8, 2.5, v) * (1 - smooth(1.6, 2.3, Math.abs(off))) * (0.35 + 0.35 * Math.max(arc, into)) * (1 - smooth(7, 11, R.qd)));
      bG *= 1 - 0.2 * early;
    } else bG *= 1 - 0.4 * early;
    bG *= 1 - 0.65 * gather;
  }
  const bend = clamp(up(R.bend, bG, 0.08, 0.16, dt, fresh), 0, 1);

  // ---- A blocker in his way.
  const fhit = R.foe && !(R.held && !fresh) ? R.fhit * (1 - 0.8 * flat) : 0;
  const frel = R.foe ? wrap(Math.atan2(R.fy, R.fx) - head) : 0;
  const loadG = R.foe ? (1 - smooth(1.5, mv === "power" ? 3.8 : lerp(3.2, 2.5, sp), R.fd)) * (1 - smooth(0.7, 1.3, Math.abs(frel))) * (1 - 0.8 * flat) * (1 - spent) : 0;
  const load = clamp(up(R.load, R.held && !fresh ? 0 : loadG, 0.07, 0.14, dt, fresh), 0, 1);
  if (R.foe && (R.work.x < 0.1 || fresh)) R.near = Math.abs(frel) > 0.08 ? Math.sign(frel) : R.side;
  // On the move past a blocker, one arm works him.
  const work = clamp(up(R.work, Math.max(load, fhit) * smooth(0.5, 0.9, sp) * smooth(2.5, 4, v) * (1 - 0.7 * burst), 0.06, 0.12, dt, fresh), 0, 1);
  const both = 1 - work;

  // ---- Carriage.
  const big = lerp(0.88, 1, hv);
  const cruise = lerp(0.53, 0.52, sp) * big;
  let lean = cruise + 0.2 * Math.max(drive, 0.7 * burst) - 0.02 * bend + 0.05 * o.j0;
  lean += (mv === "power" ? 0.1 : 0.05) * load;
  lean = lerp(lean, 0.66, gather);
  lean = lerp(0.46, lean, 0.3 + 0.7 * Math.max(fwd, gather));
  lean = lerp(lean, 0.4 + 0.08 * fwd, spent);
  let sink = lerp(0.04, 0.01, sp) + 0.025 * Math.max(drive, burst) + 0.04 * bend + 0.025 * load + 0.006 * o.j1;
  sink = lerp(sink, 0.1, gather);
  sink = lerp(Math.max(sink, 0.07 * (1 - move)), 0.04, spent);
  R.lean = lean; R.sink = sink;
  // Out of the stance he keeps whatever drive his stride has.
  R.keep = Math.max(early, burst, 0.6 * (1 - spent));
  R.legs = lerp(lerp(0.04, 0.005, sp) + 0.02 * drive, 0.05, gather) * (1 - 0.6 * spent);

  const still = (1 - smooth(0.8, 2.6, v)) * 0.85 * (1 - 0.6 * spent) * (1 - 0.8 * burst);
  const strike = Math.max(fhit, load * (mv === "power" ? 0.9 : 0.7)) * both;
  R.guard = Math.max(strike * (1 - 0.5 * spent), still, hug);
  R.punch = Math.max(fhit * both * (1 - 0.6 * spent), hug);
  R.hug = hug;
  R.high = lerp((mv === "power" ? -0.3 : -0.24) + 0.04 * o.j2, -0.16, hug);

  // Inside men keep their shoulders level.
  const plain = clamp(curve * 0.25, -0.2, 0.2) * lerp(0.45, 1, sp) * fwd;
  // Through the gap he dips the shoulder nearest the man he beat.
  R.tilt = (R.side * 0.42 * bend + plain * (1 - bend) + R.ripSide * 0.1 * rip * (1 - bend)) * (1 - 0.6 * gather);
  R.bank = R.side * 0.06 * bend;
  R.rock = lerp(0.6, 1, sp) * (1 - 0.5 * bend) * (1 - 0.6 * gather);
  R.twist = lerp(0.6, 1.1, sp) * (1 - 0.6 * gather);

  // Chest and eyes on the quarterback, or on the man in his way.
  const mind = R.on ? facing * (1 - smooth(10, 16, R.qd)) : 0;
  let aim = clamp(rel * lerp(0.6, 0.35, sp * (1 - burst)), -0.4, 0.4) * mind;
  let look = clamp(rel * 0.6, -0.7, 0.7) * mind;
  if (R.foe && load > 0.05) {
    const f = clamp(frel, -1, 1);
    aim = lerp(aim, clamp(f * 0.4, -0.3, 0.3), load * both);
    look = lerp(look, clamp(f * 0.5, -0.5, 0.5), load * 0.8);
  }
  // Slipping through, the shoulder nearest his man turns away from him,
  // unless that would take his chest off the quarterback.
  aim += -R.ripSide * 0.2 * rip * (1 - 0.8 * smooth(-0.1, 0.25, rel * R.ripSide) * mind);
  R.aim = aim; R.look = look;

  R.pump = (0.26 + 0.16 * Math.max(drive, burst)) * lerp(0.8, 1.1, sp) * smooth(1.5, 4, v) * (1 - 0.4 * smooth(7, 10, v)) * (1 - 0.5 * spent);
  R.wide = 0.06 + 0.08 * hv + 0.06 * gather;
  R.urge = clamp(0.6 + 0.4 * Math.max(drive, burst) - 0.5 * spent, 0, 1);

  // ---- One arm at a time.
  const A = R.arm, free = (1 - hug) * (1 - under);
  const ph = clamp((W.t - R.shown) / 0.6, 0, 1), sweep = smooth(0.1, 0.8, ph);
  for (let i = 0; i < 2; i++) {
    const sg = i ? -1 : 1, n = i * 4;
    let wsum = 0, x = 0, y = 0, z = 0, top = 0;
    // In the bend the inside hand drops toward the turf and the outside
    // arm rides up and out.
    const bw = bend * (sg === R.side ? 0.75 : 0.45);
    if (bw > 1e-3) {
      if (sg === R.side) { x += 0.2 * bw; y += -0.72 * bw; z += 0.25 * bw; }
      else { x += 0.4 * bw; y += -0.35 * bw; z += 0.1 * bw; }
      wsum += bw; top = bw;
    }
    const ww = sg === R.near ? work : 0;
    if (ww > 1e-3) {
      const e = ww * 1.5;
      x += 0.1 * e; y += -0.12 * e; z += 0.78 * e; wsum += e; top = Math.max(top, ww);
    }
    const rw = sg === R.ripSide ? rip : 0;
    if (rw > 1e-3) {
      // The rip: the near arm comes from low and behind up through the gap.
      const e = rw * 2;
      x += lerp(0.3, 0.05, sweep) * e; y += lerp(-0.65, 0.05, sweep) * e; z += lerp(-0.2, 0.55, sweep) * e;
      wsum += e; top = Math.max(top, rw * 0.9);
    }
    if (wsum > 1e-3) { A[n + 1] = x / wsum; A[n + 2] = y / wsum; A[n + 3] = z / wsum; }
    const goal = top * free;
    A[n] = fresh ? goal : A[n] + (goal - A[n]) * damp(0.04, dt);
  }
  return R;
}
