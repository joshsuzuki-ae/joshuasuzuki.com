// Life for the people on the sideline. Each person's pose is worked out
// here and solved into the bones the vertex shader reads.
import { B, NB, PX, PY, PZ, PITCH, TWIST, ROLL, HYAW, HPITCH, HAND, FEET, KNEE, FPITCH, FYAW, newPose, solve, solved, worldInto, frameInto, chain, foreOf, handAt } from "./rig.js";
import { hash, ease, clamp, wrap, mix, drift, burst } from "./noise.js";
import { arm, ground, temperOf, moodOf, react } from "./react.js";
import { createWalker, createGait, gaitAt, think, forget, dropAfter, placeAt, restOf, facing, homeOf } from "./gait.js";
import { createWatch } from "./watch.js";

const { sin, cos, max, min, abs, atan2, hypot } = Math;

// Styles baked into people.bin.
const IDLE = 0, GESTURE = 1, CLAP = 2, FOLLOW = 3, POINT = 4;

// What kind of figure this is, worked out once.
export function traitsOf(f) {
  if (f.traits) return f.traits;
  const [sway, turn, twist = 0, style = IDLE] = f.move, P = f.pose, body = f.body, n = f.name;
  const hold = f.hold;
  const free = [0, 1].map((s) => !(hold && (hold.both || hold.side === s)));
  const hangs = [0, 1].map((s) => P[HAND[s] + 2] < -body.arm * 0.85);
  const t = {
    sway, turn, twist, style, free, hangs,
    stand: P[PZ] > body.hip * 0.85 && n !== "p_bike",
    sit: n.includes("sit"), kneel: n.includes("kneel"), bike: n === "p_bike", knees: n === "p_knees",
    grip: n === "k_r" ? 1 : n === "k_l" ? 0 : -1,
    fixed: n === "f_oper",
    sheet: n.startsWith("c_sheet"), clip: n.endsWith("clip"), drink: n === "p_drink", chin: n === "c_chin",
    camera: style === FOLLOW,
  };
  if (f.more) Object.assign(t, f.more);
  if (t.grip >= 0) t.free[t.grip] = false;
  if (t.fixed || t.bike) t.free[0] = t.free[1] = false;
  return (f.traits = t);
}

// Idle life laid over the figure's own pose. `look` is where the ball is,
// in radians off the way the body faces; `heed` how much it matters.
export function idle(it, P, t, look, heed) {
  const f = it.f, T = it.traits, s = it.seed, body = f.body, A = body.arm / 0.6;
  P.set(f.pose);
  const breath = sin(t * 1.7 + s * 30);
  const sway = T.grip >= 0 ? 0.5 : T.sway;
  const turn = max(T.turn, T.camera || T.fixed ? 0 : 0.5);

  // Weight shifts slowly from foot to foot.
  if (T.stand && sway > 0) {
    const w = drift(t, s, 4.5, 1.6) * sway;
    P[PY] += w * 0.045;
    P[PX] += drift(t, s + 0.21, 6.3, 1.8) * 0.015 * sway;
    P[PZ] -= abs(w) * 0.012;
    P[ROLL] -= w * 0.035;
  }
  P[PITCH] += breath * 0.008 + (T.fixed || T.bike ? 0 : drift(t, s + 0.71, 6.1, 1.5) * 0.03 * min(1, max(T.twist * 1.2, sway)));

  if (T.camera) {
    // The whole upper body swings the lens after the play.
    const lim = f.hold && f.hold.foot ? 0.3 + 0.15 * heed : 0.55 + 0.3 * heed;
    const aim = clamp(look, -lim, lim) + drift(t, s + 0.4, 3.1, 1.2) * 0.1 * (1 - heed);
    P[TWIST] += aim;
    P[HYAW] += aim * 0.4;
    return;
  }
  if (T.fixed) {
    P[PY] += drift(t, s, 5, 2) * 0.025;
    for (let i = 0; i < 2; i++) handAt(body, P, i, f.ends[i * 3], f.ends[i * 3 + 1], f.ends[i * 3 + 2]);
    return;
  }

  // Head and chest follow the ball, with glances aside.
  const glance = drift(t, s + 0.13, 2.7, 0.55) * 0.4 * (1 - 0.75 * heed);
  const g = clamp(look, -1.3, 1.3);
  let tw = clamp(g * (0.35 + 0.15 * heed), -0.2 - 0.35 * heed, 0.2 + 0.35 * heed) * max(T.twist, heed * 0.8) + drift(t, s + 0.37, 5.3, 1.4) * 0.09 * T.twist;
  if (T.grip >= 0 || T.bike) tw = 0;
  if (T.sit) tw *= 0.7;
  P[TWIST] += tw;
  let nod = drift(t, s + 0.52, 3.9, 0.7) * 0.08 * turn;

  // Arms hanging at the sides move a little.
  for (let i = 0; i < 2; i++) if (T.hangs[i] && (T.free[i] || (f.hold && f.hold.swing))) {
    P[HAND[i]] += drift(t, s + 0.6 + i * 0.17, 3.7, 1.2) * 0.03;
    P[HAND[i] + 1] += breath * 0.006;
  }

  let away = 0; // how far attention is off the field
  switch (T.style) {
    case GESTURE: {
      const b = burst(t, s, 5, 0.6);
      arm(P, 1, 0.1 * A, 0.08 * A, -0.54 * A, 1 - b, -0.9, 0.4, -0.1);
      P[HAND[1] + 2] += b * 0.07 * sin(t * 7 + s * 20);
      P[HAND[1] + 1] += b * 0.06 * sin(t * 3.1 + s * 9);
      P[HAND[1]] += b * 0.04 * sin(t * 4.3);
      nod += b * 0.06 * sin(t * 8);
      break;
    }
    case CLAP: {
      const b = burst(t, s, 6, 0.45), open = (0.5 - 0.5 * cos(t * 17 + s * 40)) * b;
      for (let i = 0; i < 2; i++) { P[HAND[i] + 1] += open * 0.13 - 0.02; P[HAND[i] + 2] -= (1 - b) * 0.16; P[HAND[i]] -= (1 - b) * 0.06; }
      break;
    }
    case POINT: {
      const b = burst(t, s, 7, 0.4);
      arm(P, 1, 0.1 * A, 0.08 * A, -0.54 * A, 1 - b, -0.9, 0.4, -0.1);
      P[TWIST] += 0.2 * (1 - b);
      P[HAND[1] + 2] += b * 0.03 * sin(t * 9);
      break;
    }
    default: break;
  }
  if (T.sheet) {
    // The play sheet comes down between calls.
    const down = 1 - burst(t, s, 8, 0.55, 0.7) * (1 - heed);
    for (let i = 0; i < 2; i++) if (!T.free[i]) { P[HAND[i] + 2] -= down * 0.24; P[HAND[i]] += down * 0.05; P[HAND[i] + 1] += down * 0.08; }
    away = 0.7 * (1 - down);
    nod += down * 0.2 * (1 - heed) * (0.5 + 0.5 * drift(t, s + 0.9, 5, 1));
  } else if (T.clip) {
    away = (1 - burst(t, s, 7, 0.5, 0.6)) * (1 - heed);
    P[HPITCH] -= (1 - away) * 0.28;
    for (let i = 0; i < 2; i++) P[HAND[i] + 2] -= (1 - away) * 0.06;
  } else if (T.drink) {
    away = 1 - burst(t, s, 9, 0.3, 0.7);
    P[HPITCH] += away * 0.2;
    arm(P, f.hold.side, 0.3 * A, -0.02, -0.4 * A, away, -0.5, 0.5, -0.7);
    away = 1 - away;
  } else if (T.chin) {
    away = 0.5 * (1 - heed);
  } else if (T.bike) {
    const a = t * 6 + s * 10;
    for (let i = 0; i < 2; i++) {
      const q = a + i * Math.PI;
      P[FEET[i]] = -0.03 + cos(q) * 0.17; P[FEET[i] + 2] = 0.48 + sin(q) * 0.17;
      P[FPITCH[i]] = 0.15 + 0.15 * sin(q + 1);
    }
    P[ROLL] += sin(a) * 0.02;
    for (let i = 0; i < 2; i++) handAt(body, P, i, f.ends[i * 3], f.ends[i * 3 + 1], f.ends[i * 3 + 2]);
  } else if (T.grip >= 0) {
    // The hand on the stick stays put, its palm against the pole.
    const o = T.grip * 3;
    handAt(body, P, T.grip, f.ends[o], f.ends[o + 1] + body.sides[T.grip].sg * 0.07, f.ends[o + 2]);
  }
  const att = (0.7 + 0.3 * max(T.turn, heed)) * (1 - away * 0.8);
  P[HYAW] = P[HYAW] * (1 - 0.7 * heed) + clamp((g - tw * 0.6) * att + glance * turn, -1.1, 1.1);
  P[HPITCH] += nod;
}

// Writes a solved pose into the bone table.
const H = new Float64Array(12), ENDS = new Float64Array(12);
export function writeBones(it, P, D, o, keep = null) {
  const f = it.f, F = it.frame, c = cos(it.yaw), s = sin(it.yaw);
  frameInto(F, it.x, it.y, it.z || 0, c, s, it.k);
  D.set(F, o + B.plant * 12);
  if (f.hold && f.hold.plant) { D[o + B.plant * 12 + 3] += F[0] * f.hold.plant; D[o + B.plant * 12 + 7] += F[4] * f.hold.plant; }
  if (!f.body) { D.set(F, o + B.held * 12); return; }
  solve(f.body, P, ENDS);
  worldInto(f.body, D, o, it.x, it.y, it.z || 0, c, s, it.k);
  const h = f.hold;
  if (h) {
    const b = h.swing ? foreOf(h.side) : B.chest;
    chain(H, 0, D, o + b * 12, h.back, 0);
    if (!h.swing) {
      // Follow the hand when it leaves its place before the chest.
      const w = h.wrist, e = h.side * 3;
      const x = F[0] * ENDS[e] + F[1] * ENDS[e + 1] + F[3], y = F[4] * ENDS[e] + F[5] * ENDS[e + 1] + F[7], z = F[10] * ENDS[e + 2] + F[11];
      H[3] += x - (H[0] * w[0] + H[1] * w[1] + H[2] * w[2] + H[3]);
      H[7] += y - (H[4] * w[0] + H[5] * w[1] + H[6] * w[2] + H[7]);
      H[11] += z - (H[8] * w[0] + H[9] * w[1] + H[10] * w[2] + H[11]);
    }
    D.set(H, o + B.held * 12);
  } else D.set(F, o + B.held * 12);
  if (keep) { for (let i = 0; i < 51; i++) keep[i] = solved.W[i]; keep.set(ENDS, 51); }
}

// Lays a walker's steps over pose P.
export function stride(it, P, G) {
  const f = it.f, body = f.body, T = it.traits, A = body.arm / 0.6;
  const c = cos(G.yaw), n = sin(G.yaw), k = 1 / (it.k || 1), F = G.feet;
  const go = G.go, run = G.run, sw = G.swing;
  for (let s = 0; s < 2; s++) {
    const o = s * 5, q = FEET[s], kn = KNEE[s], dx = (F[o] - G.x) * k, dy = (F[o + 1] - G.y) * k;
    const pitch = F[o + 4], yaw = wrap(F[o + 3] - G.yaw);
    P[q] = c * dx + n * dy; P[q + 1] = c * dy - n * dx;
    // Toes down lifts the ankle; toes up barely does.
    P[q + 2] = body.ankle + F[o + 2] * k + (pitch > 0 ? pitch * 0.14 : -pitch * 0.03) * body.k;
    P[FPITCH[s]] = pitch; P[FYAW[s]] = yaw + (s ? -0.08 : 0.08) * (1 - go);
    P[kn] = cos(yaw); P[kn + 1] = sin(yaw) * (s ? -1 : 1) + 0.12; P[kn + 2] = 0;
  }
  const still = 1 - go;
  P[PX] = (P[PX] - f.pose[PX]) * still;
  P[PY] = (P[PY] - f.pose[PY]) * still + G.sway * 0.022 * body.k;
  P[PZ] = mix(P[PZ], body.hip - 0.012 * body.k, go) + G.bob * 0.018 * body.k - run * 0.04 * body.k;
  P[ROLL] = P[ROLL] * still - G.sway * 0.02;
  P[PITCH] += (0.05 + 0.13 * run) * go;
  // Shoulders turn against the hips.
  P[TWIST] += -sw * (0.1 + 0.08 * run) * go + G.turn * 0.5;
  P[HYAW] += G.turn * 0.6;
  if (go > 0) {
    for (let s = 0; s < 2; s++) {
      const held = f.hold && f.hold.swing && f.hold.side === s;
      if (!T.free[s] && !held) continue;
      const a = (s ? sw : -sw) * (held ? 0.5 : 1);
      const reach = mix(0.17, 0.24, run) * A;
      const x = mix(0.06, 0.14, run) * A + a * reach;
      const z = mix(-0.55 + abs(a) * 0.04, -0.3 + a * 0.07, run) * A;
      arm(P, s, x, (held ? 0.17 : 0.09) * A, z, go, -1, 0.3, -0.2 - run * 0.4);
    }
  }
  if (go > 0 && T.sheet) {
    // The play sheet comes down on the move.
    const h = HAND[f.hold.side];
    P[h + 2] = mix(P[h + 2], f.pose[h + 2] - 0.26, go);
    P[h] = mix(P[h], f.pose[h] + 0.05, go); P[h + 1] = mix(P[h + 1], f.pose[h + 1] + 0.08, go);
  }
  ground(body, P, 0.985);
}

// Looks up after a ball in the air.
function track(it, P, S, heed) {
  const T = it.traits;
  if (heed <= 0 || T.fixed) return;
  const F = S.focus, d = max(6, hypot(F[0] - it.x, F[1] - it.y));
  const up = clamp(atan2(F[2] - 1.7, d), 0, 0.5);
  P[HPITCH] -= up * heed * 0.8;
  if (T.camera) P[PITCH] -= up * heed * 0.4;
  else if (T.stand && T.grip < 0 && it.watch) P[PITCH] += 0.05 * heed; // leaning in
  else if (T.sit && it.watch) P[PITCH] -= 0.06 * heed;
}

export function createMotion(men, table, onPose = null, watch = createWatch()) {
  const D = table.data, S = watch.state;
  const ball = [26.67, 40];
  const walkers = [];
  for (const it of men) {
    it.frame = new Float64Array(12);
    it.bone = table.at(it.id);
    it.who = it.bone + NB * 12;
    D[it.who + 1] = 1; D[it.who + 2] = it.z || 0; D[it.who + 3] = it.z ? 0 : 1;
    it.posedAt = -1e9;
    if (!it.f.body) { writeBones(it, null, D, it.bone); continue; }
    it.traits = traitsOf(it.f);
    it.pose = newPose();
    it.temper = temperOf(it);
    if ((it.lane || it.pivot) && it.traits.stand) {
      const body = it.f.body, k = it.k || 1, P0 = it.f.pose;
      const L = it.lane || { x: it.x, y: it.y, len: 0, s: 0, face: it.x < 26.67 ? 0 : Math.PI, role: "pivot" };
      const wide = clamp((P0[FEET[0] + 1] - P0[FEET[1] + 1]) / 2, 0.12, 0.17);
      it.walker = createWalker({ ...L, wide: wide * k, leg: body.leg * k, seed: it.seed, pace: 0.92 + 0.16 * hash(it.seed * 3.1), stagger: (hash(it.seed * 9.7) - 0.5) * 0.1 * k });
      it.walker.home.yaw = it.yaw;
      it.walker.team = it.temper.team;
      it.gait = createGait();
      walkers.push(it);
    }
  }

  // Where the ball is, off the way this person faces.
  const aim = (it) => {
    const F = S.on ? S.focus : ball;
    const a = wrap(atan2(F[1] - it.y, F[0] - it.x) - it.yaw);
    if (!S.on) return it.watch || it.traits.camera ? clamp(a, -0.6, 0.6) : 0;
    // Behind the back, attention lets go before it would swing across.
    const g = clamp(a, -1.3, 1.3) * (1 - ease((abs(a) - 2.2) / 0.8));
    if (it.watch || it.traits.camera) return g;
    return it.temper.team >= 0 || it.traits.grip >= 0 ? g * S.heed * 0.8 : 0;
  };

  let frontier = -1e9, thought = -1e9, wasReplay = false, wasPhase = "";
  const seatWalkers = () => {
    const F = S.on ? S.focus : [ball[0], ball[1], 1];
    walkers.forEach((it, i) => {
      const w = it.walker, s = homeOf(w, F, S.los);
      placeAt(w, s, facing(w, s, F));
      // Some set off at once, so the sideline is never all still.
      w.next = S.clock + (w.role === "coach" ? 0.2 + (i % 2) * 0.8 : w.role === "drift" ? hash(it.seed * 4.4) * 3 : 0.8 + hash(it.seed * 4.4) * 4);
      w.keep = S.clock;
    });
    frontier = thought = -1e9;
  };
  const put = (it) => {
    const G = gaitAt(it.walker, S.clock, it.gait);
    it.x = G.x; it.y = G.y; it.yaw = G.yaw;
    if (it.at) { it.at.center.x = G.x; it.at.center.y = G.y; }
  };

  const api = {
    walkers, state: S,
    // Before any play is watched: everyone faces the ball's spot.
    settle(x, y, los) {
      ball[0] = x; ball[1] = y;
      if (S.on) return;
      watch.seat(x, y); S.los = los;
      seatWalkers();
      for (const it of walkers) put(it);
    },
    // Advances the walkers to the clock. True when someone moved.
    step() {
      const t = S.clock;
      if (wasReplay && !S.replay && t < frontier) {
        // Out of a replay part way through: what was planned after this is off.
        for (const it of walkers) { dropAfter(it.walker, t); it.walker.next = max(t, restOf(it.walker).t) + 0.3 + hash(it.seed * 5.5 + t) * 2.5; it.walker.keep = t; }
        frontier = thought = -1e9;
      }
      if (S.on && !S.replay && S.phase === "presnap" && (wasReplay || wasPhase !== "presnap")) {
        // Time has passed between snaps: whoever would have a long way to
        // go is found near the new spot.
        for (const it of walkers) {
          const w = it.walker;
          if (w.role !== "coach" && w.role !== "camera") continue;
          const home = homeOf(w, S.focus, S.los), here = gaitAt(w, t, it.gait).s, gap = abs(home - here);
          if (S.jump && gap > 12) {
            const s = home + (here > home ? 4 : -4);
            placeAt(w, s, facing(w, s, S.focus));
            w.next = t + 0.3 + hash(it.seed * 2.2 + t) * 1.5; w.keep = t;
          } else if (gap > 5) w.next = min(w.next, t + 0.4 + hash(it.seed * 2.2 + t));
        }
        thought = -1e9;
      }
      wasReplay = S.replay; wasPhase = S.phase;
      if (t >= frontier && (t - thought >= 0.1 || thought < -1e8)) {
        const keep = S.play ? max(t - 90, min(S.play.c0, t) - 2) : t - 20;
        for (const it of walkers) { forget(it.walker, keep); think(it.walker, t, S); }
        thought = t;
      }
      if (t > frontier) frontier = t;
      let moved = false;
      for (const it of walkers) {
        const x = it.x, y = it.y;
        put(it);
        if (x !== it.x || y !== it.y) moved = true;
      }
      return moved;
    },
    pose(it, t) {
      if (!it.traits) return;
      const P = it.pose, T = it.traits;
      if (it.walker) put(it);
      const heed = S.on ? (it.watch || T.camera ? S.heed : S.heed * 0.6) : 0;
      idle(it, P, t, aim(it), heed);
      if (S.on) track(it, P, S, heed);
      if (it.walker) stride(it, P, it.gait);
      const m = S.on ? moodOf(it, S) : null;
      it.mood = m ? (m.won ? m.w : -m.w) : 0;
      if (m) {
        react(it, P, m.won, m.size, m.w, m.t, S.id);
        if (it.walker) ground(it.f.body, P);
      }
      writeBones(it, P, D, it.bone, it.joints || null);
      it.posedAt = t;
      if (onPose && it.joints) onPose(it);
    },
    fade(it) { D[it.who + 1] = it.fade; },
    done() { table.tex.needsUpdate = true; },
  };
  return api;
}
