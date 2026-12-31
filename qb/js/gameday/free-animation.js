// What a freely scrambled quarterback's body does (js/sim/free-scramble.js).
// Shared by the Gameday motion and the newer figures. Everything here reads
// positions, velocities and timestamps, so a replay shows what live play
// showed. Nothing applies before `state.free` exists or before he breaks
// out of his drop.

import { FREE } from "../sim/free-scramble.js";

const DOWNFIELD = Math.PI / 2;
const TAU = Math.PI * 2;
const hyp = Math.hypot;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => a - TAU * Math.round(a / TAU);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// When the player took him out of his drop for good. A simulation that lets
// a step shift the drop marks that as `broke`; otherwise it is his first steer.
export const freeLeft = (f) => (f.broke === undefined ? f.since : f.broke === null ? Infinity : f.broke);

// When his body began to move on its own feet. A brief breakout let go
// takes the drop up again and clears `broke`. He catches up with the drop
// at a run, so from his first breakout (`firstBroke`) his feet stay his own.
export const freeSince = (f) => (Number.isFinite(f.firstBroke) ? Math.min(f.firstBroke, freeLeft(f)) : freeLeft(f));

// Whether the drop is carrying him again after a brief breakout.
export const freeRegains = (s) => !!s.free && Number.isFinite(s.free.firstBroke) && s.t >= s.free.firstBroke - 1e-6 && s.t < freeLeft(s.free) - 1e-6 && !(s.drop && s.drop.boot);

// Whether he was out of his drop when he threw. A step that only shifted
// the drop until the throw itself leaves that throw as it was.
export const freeThrown = (s, ti = s.throwInfo) => !!(s.free && ti && (s.free.broke === undefined ? ti.t >= s.free.since - 1e-6 : ti.t > freeSince(s.free) + 1e-6));

// Whether the player has taken the quarterback out of his drop by now.
export const scrambling = (s) => !!(s && s.free && s.phase !== "presnap" && s.t >= freeSince(s.free) - 1e-6 && !(s.throwInfo && s.free.broke !== undefined && !freeThrown(s)));

// How hard he brakes once he has thrown.
export const freeDecel = (s, p = s.qb) => (s.free && s.free.broke !== undefined && FREE.brake > 0 ? FREE.brake : (p.attrs && p.attrs.decel) || 13);

// Whether he has become a runner by now. On a tape the flags may be the
// end of the play's, so the times decide.
export function freeRunner(s) {
  if (s.tucked > 0 && s.t >= s.tucked - 1e-6) return true;
  if (Number.isFinite(s.crossedAt)) return s.t >= s.crossedAt - 1e-6;
  if (!s.qbRunner) return false;
  return !s.tape || s.qb.y > s.los + 0.3;
}

// Whether he still has the ball behind the line, looking to throw.
export function freePasser(s) {
  if (!scrambling(s) || s.phase !== "live" || s.carrier || !s.ball || s.ball.state !== "held") return false;
  if (s.throwInfo && s.t >= s.throwInfo.t) return false;
  return !freeRunner(s);
}

// 0..1: how far out of his drop he is, for easing things in.
export const freeIn = (s, span = 0.25) => (scrambling(s) ? smooth(0, span, s.t - freeSince(s.free)) : 0);

// 0..1: how much his movement is a run rather than a step in the pocket.
export const freeRun = (v) => smooth(2.2, 4.6, v);

// Where his eyes are: the player's look live, his recorded facing on a tape.
export function freeEyes(s, p = s.qb) {
  const e = s.qbEyes;
  if (!s.tape && e && Number.isFinite(e.angle)) return e.angle;
  if (!Number.isFinite(p.facing)) return DOWNFIELD;
  if (!s.free || s.free.face === undefined) return p.facing;
  // Where the recorded facing leans into the run, take that lean back out.
  const v = hyp(p.vx || 0, p.vy || 0), face = wrap(p.facing - DOWNFIELD), rel = wrap(Math.atan2(p.vy || 0, p.vx || 0) - DOWNFIELD);
  const w = clamp((v - 3.6) / 2.6, 0, 1) * clamp((2.9 - Math.abs(rel)) / 0.7, 0, 1);
  if (w <= 0) return p.facing;
  return DOWNFIELD + face - clamp(clamp(rel, -1.7, 1.7), -0.9, 0.9) * w * 0.7;
}

// Seen from his own helmet the ball rides in front of his body, so his
// body has to face where the camera looks. The simulation turns it into
// the run, which would carry the ball out of the picture. `yaw` is the
// camera's heading when known. Null when the simulation's facing stands.
// A throw called turns him with his eyes to his man, straight from the view.
export function freeHelmet(s, p, yaw) {
  if (!freePasser(s) || s.qbRunner) return null;
  if (s.throwQueue) {
    const e = s.qbEyes;
    return !s.tape && e && Number.isFinite(e.angle) ? e.angle : freeAim(s, p);
  }
  return Number.isFinite(yaw) ? yaw : freeEyes(s, p);
}

// Just after the throw the simulation's facing may still be coming round
// from the run. Until it has, he goes on turning to where he threw.
export function freeHelmetAfter(s, p, H) {
  const ti = s.throwInfo;
  if (!H || s.phase !== "air" || !freeThrown(s, ti) || s.t - ti.t > 0.4) return null;
  const aim = freeAim(s, p);
  return aim === null || Math.abs(wrap(aim - p.facing)) < 0.1 ? null : aim;
}

// How far the helmet body turns this frame toward `swing` radians off.
// It comes round gently at first and then stays close behind the view.
export function freeHelmetTurn(H, swing, dt, loading = false) {
  if (!(dt > 0)) return 0;
  if (loading) { H.near = false; return clamp(swing * (1 - Math.exp(-dt * 24)), -14 * dt, 14 * dt); }
  H.t += dt;
  let go = clamp(swing * (1 - Math.exp(-dt * (12 + 28 * smooth(0, 0.3, H.t)))), -14 * dt, 14 * dt);
  const left = swing - go;
  if (Math.abs(left) <= 0.12) H.near = true;
  else if (H.near) go += left - Math.sign(left) * 0.12;
  return go;
}

// Which way round his hips turn from his eyes to the way he runs. He
// opens to the side of the field he runs to; straight back, to his
// throwing side, as a passer drops. `side` is the side kept so far (0 for
// none). Returns [turn, side].
export function freeOpen(travel, look, side = 0) {
  const field = wrap(travel - DOWNFIELD), L = wrap(look - DOWNFIELD);
  let f = field;
  if (Math.abs(field) > 2.7) {
    // Near straight back he keeps the side he had.
    side = side || (field > 0 && field < 2.95 ? 1 : -1);
    if (field * side < 0) f += side * TAU;
  } else if (Math.abs(field) > 0.3) side = Math.sign(field);
  return [f - L, side];
}

// How far his hips turn from `look` toward `travel` at `v` yards a second.
// A step in the pocket keeps him nearly square; a run takes his hips with
// him, held back only as far as lets his head stay on what he watches.
// Returns [turn, side].
export function freeHips(travel, look, v, side = 0) {
  const [rel, kept] = freeOpen(travel, look, side);
  const run = freeRun(v);
  // Backing away down the field, the hips open later and less far.
  const back = smooth(2.0, 2.8, Math.min(Math.abs(rel), Math.abs(wrap(travel - DOWNFIELD)) + 0.2));
  const most = 2.0 - 0.8 * back;
  const share = (0.25 + 0.6 * run) * (1 - 0.35 * back * (1 - smooth(4.5, 6.5, v)));
  return [clamp(rel * share, -most, most), kept];
}

// How a throw sits against the way he was moving. `rel` is the throw's
// turn from his travel (left positive).
//   k       0..1 how fast he was going
//   flow    0..1 throwing with the flow
//   across  0..1 throwing back across his body
//   back    0..1 throwing while drifting away
//   closed  0..1 moving to his left, which shuts a right-hander's hips
// `info` is state.throwInfo.run when the simulation gives one. `sure` is
// whether its speed is the speed he threw at (freeSure).
export function freeThrowShape(vx, vy, aim, info = null, sure = true) {
  const given = info && typeof info === "object" ? info : null;
  if (sure && given && Number.isFinite(given.vx) && Number.isFinite(given.vy)) { vx = given.vx; vy = given.vy; }
  const v = hyp(vx, vy);
  const dir = v > 0.3 ? Math.atan2(vy, vx) : aim;
  const rel = wrap(aim - dir);
  const k = smooth(2, 6.2, v);
  const ux = Math.cos(dir);
  let back = smooth(0.35, 0.75, -Math.sin(dir));
  let across = Math.max(smooth(0.4, 0.7, Math.abs(ux)) * smooth(0.15, 0.4, -Math.sign(ux) * Math.cos(aim)), smooth(1.6, 2.3, Math.abs(rel))) * (1 - back);
  const way = given && given.way;
  if (way === "across") { across = Math.max(across, 0.8); back = Math.min(back, 0.2); }
  else if (way === "back") { back = Math.max(back, 0.8); across = Math.min(across, 0.2); }
  else if (way === "flow") { across = Math.min(across, 0.3); back = Math.min(back, 0.3); }
  const flow = clamp(1 - Math.max(across, back), 0, 1);
  return { v, vx, vy, dir, rel, k, flow: flow * k, across: across * k, back: back * k, closed: smooth(0.3, 1.2, -rel) * k };
}

// The pace in throwInfo.run lingers after he lets go of his run, so it is
// the speed he threw at only while he was still steering.
export const freeSure = (ti) => !ti || !ti.run || (ti.platform !== "set" && ti.platform !== "resetting");

// The velocity he threw with, guessed on a tape that was not seen live.
// Before the throw: from where he is to where he threw. After it: what is
// left of it, with the braking put back.
export function freeThrowGuess(s, p, at) {
  const ti = s.throwInfo, r = ti.t - s.t, vx = p.vx || 0, vy = p.vy || 0, v = hyp(vx, vy);
  // Thrown set: he had stopped, however fast he moves now.
  if (ti.platform === "set" && Math.abs(r) > 0.05) return [0, 0];
  if (!freeSure(ti) && Math.abs(r) > 0.05) {
    // He had let go, and was braking for at most a fifth of a second.
    const dec = freeDecel(s, p), most = hyp(ti.run.vx || 0, ti.run.vy || 0) || 9;
    const dx = r > 0 ? at.x - p.x : p.x - at.x, dy = r > 0 ? at.y - p.y : p.y - at.y, d = hyp(dx, dy);
    const [ux, uy] = v > 0.3 ? [vx / v, vy / v] : d > 0.02 ? [dx / d, dy / d] : [0, 0];
    const was = r > 0 ? Math.max(0, Math.max(v, Math.min(most, d / r)) - dec * Math.min(r, 0.1)) : v > 0.3 ? v - dec * r : Math.sqrt(2 * dec * d);
    const sp = Math.min(most, was);
    return [ux * sp, uy * sp];
  }
  if (r > 0.05) {
    const mx = (at.x - p.x) / r, my = (at.y - p.y) / r, m = hyp(mx, my);
    if (m > 10) return [vx, vy];
    const w = smooth(0.1, 0.35, r) * 0.5;
    return [vx + (mx - vx) * w, vy + (my - vy) * w];
  }
  if (r < 0 && v > 0.3) {
    const decel = freeDecel(s, p), was = Math.min(9, v - decel * r);
    return [(vx / v) * was, (vy / v) * was];
  }
  return [vx, vy];
}

// 0..1: how much the rest of the field minds him. It grows as he leaves
// the pocket and holds while the ball is in his hands.
export function freeNotice(s) {
  if (!scrambling(s) || s.phase !== "live" || s.carrier || !s.ball || s.ball.state !== "held") return 0;
  // The field minds only a breakout he keeps to.
  const left = freeLeft(s.free);
  if (s.t < left) return 0;
  if (s.throwInfo && s.t >= s.throwInfo.t) return 0;
  const q = s.qb, v = hyp(q.vx || 0, q.vy || 0);
  const out = Math.max(smooth(2.5, 5.5, Math.abs(q.x - (s.ballX ?? q.x))), smooth(3.5, 6, v) * 0.8);
  const on = s.scramble && (!Number.isFinite(s.scramble.t0) || s.t >= s.scramble.t0) ? 1 : 0;
  return Math.max(out, on) * smooth(0.15, 0.6, s.t - left);
}

// Where `p` looks while the quarterback scrambles, or null when he keeps
// his own look. `watch` is where he looks now. Returns { to, w }.
export function freeWatch(s, p, watch, notice) {
  if (!(notice > 0) || p === s.qb || p.pos === "OL" || p.down > 0) return null;
  const q = s.qb, dx = q.x - p.x, dy = q.y - p.y, d = hyp(dx, dy);
  if (d < 0.5) return null;
  const to = Math.atan2(dy, dx), v = hyp(p.vx || 0, p.vy || 0);
  const off = Math.abs(wrap(to - watch));
  if (p.side === "D") {
    if (p.rush && p.rush.phase !== "dropped") return null;
    if (!s.tape && p.blockedUntil > s.t) return null;
    // Deep men keep half an eye on their receivers.
    const deep = smooth(16, 30, d);
    // Running flat out away from him, he looks where he runs.
    const away = v > 1 ? smooth(1.9, 2.7, Math.abs(wrap(to - Math.atan2(p.vy, p.vx)))) * smooth(5, 8, v) : 0;
    const w = notice * (1 - 0.35 * deep) * (1 - 0.7 * away);
    return w > 0.01 ? { to, w, off } : null;
  }
  const r = p.route;
  if (p.block || p.screenBlock || (r && (r.block || r.stalk)) || p.status === "blocking") return null;
  // A receiver still running his route flat out glances back only now and then.
  const beat = ((p.num || 0) * 0.37 + ((p.home && p.home.x) || 0) * 0.11) % 1;
  const glance = smooth(0.55, 0.8, 0.5 + 0.5 * Math.sin((s.t - freeLeft(s.free)) * 2.6 + beat * TAU));
  // Once the scramble drill is on he keeps finding the ball.
  const drill = s.scramble && Number.isFinite(s.scramble.t0) ? smooth(0.2, 0.7, s.t - s.scramble.t0) : 0;
  const settled = 1 - smooth(4, 7.5, v);
  const w = notice * Math.max(settled, 0.55 * glance, 0.7 * drill);
  return w > 0.01 ? { to, w, off } : null;
}

// Keeps a freely scrambled quarterback where the simulation has him and
// moves his own men out of his way. A defender who misses him falls to one
// side of his path. `men` are { x, y, p, pose }.
const LINEMEN = new Set(["OL", "DL", "EDGE"]);
export function createFreeRoom() {
  const mem = new Map();
  return {
    reset() { mem.clear(); },
    mem,
    // After he has thrown, whoever gave way eases back.
    settle(men, scale, dt, cut) {
      if (cut) mem.clear();
      if (!mem.size) return;
      const most = 2 * scale * Math.min(Math.max(dt, 0), 0.05);
      for (const m of men) {
        const o = mem.get(m.p.id);
        if (!o) continue;
        const e = hyp(o.x, o.y);
        if (e <= most) { mem.delete(m.p.id); continue; }
        o.x *= 1 - most / e; o.y *= 1 - most / e;
        m.x += o.x; m.y += o.y;
      }
    },
    update(men, qb, scale, dt, cut, on) {
      if (cut) mem.clear();
      const step = Math.min(Math.max(dt, 0), 0.05);
      const q = qb.p, vx = q.vx || 0, vy = q.vy || 0, v = hyp(vx, vy);
      for (const m of men) {
        if (m === qb) continue;
        const foe = m.p.side !== q.side;
        let o = mem.get(m.p.id);
        let gx = 0, gy = 0;
        const down = !!(m.pose && (m.pose.kind === "down" || m.pose.fall > 0.3));
        if (on && !m.fixed && (foe ? down : !down)) {
          const need = (foe ? 0.75 : (LINEMEN.has(m.p.pos) ? 0.5 : 0.31) + 0.31 + 0.12) * scale;
          let dx = m.x - qb.x, dy = m.y - qb.y;
          const d = hyp(dx, dy);
          if (d < need + 3 * scale) {
            // He gives way to the side of the path he is already on.
            let ux, uy, along = 0, lat = d;
            const runs = v > 1;
            if (runs) {
              ux = vx / v; uy = vy / v;
              along = dx * ux + dy * uy; lat = -dx * uy + dy * ux;
            }
            if (!o) mem.set(m.p.id, (o = { x: 0, y: 0, side: 0 }));
            if (runs) {
              // Already moved aside, he stays on that side through a cut.
              const held = hyp(o.x, o.y) > 0.1 * scale;
              if (held) { const now = -o.x * uy + o.y * ux; if (Math.abs(now) > 0.05 * scale) o.side = now < 0 ? -1 : 1; }
              else if (!o.side || Math.abs(lat) > 0.5 * need) o.side = lat < 0 ? -1 : 1;
              const reach = need + Math.min(2.2, v * 0.3) * scale;
              const near = along > 0 ? 1 - smooth(need * 0.6, reach, along) : 1 - smooth(need * 0.8, need * 1.8, -along);
              const push = Math.max(0, need - lat * o.side) * near;
              gx = -uy * o.side * push; gy = ux * o.side * push;
            }
            // Whatever is left over is pushed straight out.
            dx += gx; dy += gy;
            const e = hyp(dx, dy);
            if (e < need) {
              const was = hyp(o.x, o.y), keep = was > 0.1 * scale && e < 0.5 * need;
              const nx = keep ? o.x / was : e > 1e-3 ? dx / e : 1, ny = keep ? o.y / was : e > 1e-3 ? dy / e : 0;
              const b = dx * nx + dy * ny, out = keep ? -b + Math.sqrt(Math.max(0, b * b + need * need - e * e)) : need - e;
              gx += nx * out; gy += ny * out;
            }
          }
        }
        if (!o) continue;
        const ex = gx - o.x, ey = gy - o.y, e = hyp(ex, ey);
        const out = hyp(gx, gy) > hyp(o.x, o.y);
        const most = (out ? (foe ? 10 : 8) : 2.5) * scale * step, k = cut ? 1 : e > most ? most / e : 1;
        o.x += ex * k; o.y += ey * k;
        if (!gx && !gy && hyp(o.x, o.y) < 1e-3) { mem.delete(m.p.id); continue; }
        m.x += o.x; m.y += o.y;
      }
    },
  };
}

// Where a throw goes, as a heading from where he threw it.
export function freeAim(s, p = s.qb) {
  const ti = s.throwInfo, b = s.ball || {};
  if (ti && (s.t >= ti.t - 1e-6 || s.phase === "air")) {
    const to = ti.aim || b.target || (s.byId && s.byId[ti.targetId]), at = ti.qb || b.from || p;
    return to ? Math.atan2(to.y - at.y, to.x - at.x) : null;
  }
  const q = s.throwQueue, r = q && s.byId && s.byId[q.id];
  if (!r) return null;
  const lead = 0.5;
  return Math.atan2(r.y + (r.vy || 0) * lead - p.y, r.x + (r.vx || 0) * lead - p.x);
}

// ---- The Gameday quarterback's hips, chest and eyes.

export const createFreeBody = () => ({ side: 0, dir: DOWNFIELD, v: 0, vx: 0, vy: 0, ax: 0, ay: 0, run: 0, aim: null, shape: null, thrown: null, t: 0, mode: "", hips: 0, look: 0, chest: 0, lean: [0, 0], since: 0, carry: 0, past: 0, coast: 1 });

// A pass that dies before he has finished throwing. Returns the seconds
// his follow-through has run on past a stopped clock, or -1 once it is
// over. `B` is the body he threw with, or null after a cut; `rolls` is
// whether the play's clock still runs. `lets` is when the picture takes
// him off to walk back, if it does.
export function freeFinish(B, s, dt, rolls, lets = Infinity) {
  const ti = s.throwInfo;
  if (s.phase !== "dead" || !ti || s.carrier || !s.ball || s.ball.state !== "dead" || !freeThrown(s, ti)) return -1;
  const past = rolls ? 0 : B ? B.past + dt : 0;
  const since = s.t - ti.t + past;
  return since >= 0 && since < 0.5 && past <= lets ? past : -1;
}

// Steers `B` for one frame. `face` is where his hips point now. Fills
// B.hips (goal), B.look (where his eyes go), B.mode, B.rate.
export function steerFree(B, s, p, vx, vy, face, dt, cut, lead = 0) {
  const v = hyp(vx, vy), ti = s.throwInfo;
  if (cut) { B.side = 0; B.vx = vx; B.vy = vy; B.ax = B.ay = 0; B.v = v; B.thrown = null; }
  else if (dt > 0) {
    const e = 1 - Math.exp(-dt * 10);
    B.ax += (clamp((vx - B.vx) / dt, -20, 20) - B.ax) * e;
    B.ay += (clamp((vy - B.vy) / dt, -20, 20) - B.ay) * e;
    B.vx = vx; B.vy = vy;
    B.v += (v - B.v) * (1 - Math.exp(-dt * 16));
  }
  if (v > 0.6) B.dir = Math.atan2(vy, vx);
  else if (cut) B.dir = face;
  B.run = freeRun(B.v);
  B.since = s.t - freeSince(s.free);
  const thrown = !!ti && (s.t >= ti.t - 1e-6 || s.phase === "air") && !s.carrier;
  const since = thrown ? Math.max(0, s.t - ti.t + lead) : -1;
  B.t = since;
  let eyes = freeEyes(s, p);
  B.rate = 10;
  if (freeRunner(s) && !thrown) {
    B.mode = "carry";
    B.hips = v > 0.8 ? B.dir : face;
    B.look = B.hips;
    B.side = 0;
    B.shape = null;
  } else {
    const aim = freeAim(s, p);
    if (thrown && aim !== null) {
      if (B.thrown !== ti) { B.thrown = ti; B.shape = freeThrowShape(...freeThrowGuess(s, p, ti.qb || p), aim, ti.run, freeSure(ti)); }
      B.mode = "throw"; B.aim = aim;
    } else if (aim !== null && s.phase === "live") {
      B.mode = "load"; B.aim = aim; B.thrown = null;
      B.shape = freeThrowShape(vx, vy, aim);
    } else { B.mode = "pocket"; B.aim = null; B.shape = null; B.thrown = null; }
    if (B.aim !== null) eyes = B.aim;
    // Eyes kept to the half of the field he plays toward.
    const look = DOWNFIELD + clamp(wrap(eyes - DOWNFIELD), -1.9, 1.9);
    B.look = B.aim !== null ? B.aim : look;
    const [turn, side] = freeHips(B.dir, B.look, B.v, B.side);
    B.side = side;
    if (B.mode === "pocket") {
      // Set, he stands a little closed, as a passer does.
      B.hips = B.look + turn - 0.3 * (1 - B.run);
    } else {
      // Through a throw his hips come round as far as his chest needs.
      const S = B.shape, open = thrown ? smooth(-0.05, 0.25, since) : 0;
      const base = -0.55 + 0.6 * open;
      const most = 0.8 + 0.1 * S.across;
      const [rel] = freeOpen(B.dir, B.aim, B.side);
      const kept = clamp(rel * 0.9 - base, -most, most) * smooth(1, 3.5, B.v);
      B.hips = B.aim + base + kept;
      if (thrown) B.hips += wrap(face - B.hips) * smooth(0.6, 1.2, since) * (1 - smooth(0.5, 1.5, B.v));
      B.rate = 12;
    }
  }
  B.carry = cut ? +(B.mode === "carry") : clamp(B.carry + (B.mode === "carry" ? dt / 0.3 : -dt / 0.3), 0, 1);
  // He leans into his run and against a cut or a stop.
  const lx = vx * 0.03 + B.ax * 0.011, ly = vy * 0.03 + B.ay * 0.011, n = hyp(lx, ly), m = n > 0.3 ? 0.3 / n : 1;
  const g = cut ? 1 : 1 - Math.exp(-dt * 12);
  B.lean[0] += (lx * m - B.lean[0]) * g; B.lean[1] += (ly * m - B.lean[1]) * g;
  return B;
}

// How far his shoulders turn from his hips toward his eyes.
export function freeChest(B, look) {
  if (B.mode === "throw" || B.mode === "load") return clamp(look, -1.15, 1.15);
  return clamp(look * 0.55, -0.85, 0.85);
}
