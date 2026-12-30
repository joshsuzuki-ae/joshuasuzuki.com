// How people on the sideline take a play: arms up, fists pumping and
// clapping for the side that won it; hands on heads, hanging heads and
// hands on knees for the side that lost it. No drawing here.
import { PX, PY, PZ, PITCH, TWIST, ROLL, HYAW, HPITCH, HAND, ELBOW, FEET, KNEE, FPITCH, FYAW, handAt } from "./rig.js";
import { hash, ease, clamp, mix } from "./noise.js";

const { sin, cos, abs, max, min, floor, PI } = Math;

export function arm(P, s, x, y, z, w, ex = -0.3, ey = 0.5, ez = -0.8) {
  if (w <= 0) return;
  const h = HAND[s], e = ELBOW[s];
  P[h] += (x - P[h]) * w; P[h + 1] += (y - P[h + 1]) * w; P[h + 2] += (z - P[h + 2]) * w;
  P[e] += (ex - P[e]) * w; P[e + 1] += (ey - P[e + 1]) * w; P[e + 2] += (ez - P[e + 2]) * w;
}
const to = (P, i, v, w) => { P[i] += (v - P[i]) * w; };
const H4 = [0, 0, 0];
// A hand toward a point in model space.
function reachTo(body, P, s, x, y, z, w, ex, ey, ez) {
  const h = HAND[s];
  H4[0] = P[h]; H4[1] = P[h + 1]; H4[2] = P[h + 2];
  handAt(body, P, s, x, y, z);
  const a = P[h], b = P[h + 1], c = P[h + 2];
  P[h] = H4[0]; P[h + 1] = H4[1]; P[h + 2] = H4[2];
  arm(P, s, a, b, c, w, ex, ey, ez);
}

// Lowers the hips until both feet can be reached.
export function ground(body, P, slack = 0.985) {
  const J = body.J;
  let top = 1e9;
  for (let s = 0; s < 2; s++) {
    const S = body.sides[s], f = FEET[s];
    const dx = P[f] - (P[PX] + S.hip[0] - J[0]), dy = P[f + 1] - (P[PY] + S.hip[1] - J[1]);
    const L = (S.l1 + S.l2) * slack, up = Math.sqrt(max(0.01, L * L - dx * dx - dy * dy));
    top = min(top, P[f + 2] + up - (S.hip[2] - J[2]));
  }
  // A soft floor, so the hips never knock against it.
  const d = P[PZ] - top, r = 0.02;
  if (d > r) P[PZ] = top; else if (d > -r) P[PZ] -= ((d + r) * (d + r)) / (4 * r);
  return P;
}

// Stands a seated, kneeling or stooping body up, by `w`.
export function rise(it, P, w) {
  if (w <= 0) return;
  const body = it.f.body, T = it.traits, B0 = it.f.pose;
  if (T.sit) {
    // Feet stay where they were; the hips come forward over them.
    const fx = (B0[FEET[0]] + B0[FEET[1]]) / 2;
    to(P, PX, fx - 0.04, ease(w * 1.3));
    to(P, PZ, body.hip - 0.01, ease(w * 1.15 - 0.15));
    to(P, PITCH, 0.04, w);
    P[PITCH] += sin(PI * clamp(w, 0, 1)) * 0.45;
    for (let s = 0; s < 2; s++) { const k = KNEE[s]; to(P, k, 1, w); to(P, k + 1, 0.15, w); to(P, k + 2, 0, w); }
  } else if (T.kneel || T.lunge) {
    to(P, PX, 0.12, w); to(P, PZ, body.hip - 0.01, ease(w));
    to(P, PITCH, 0.04, w);
    P[PITCH] += sin(PI * clamp(w, 0, 1)) * 0.35;
    for (let s = 0; s < 2; s++) {
      const f = FEET[s], k = KNEE[s], g = ease(s ? w * 1.6 : w * 1.6 - 0.6);
      to(P, f, 0.12 + (s ? -0.04 : 0.04), g); to(P, f + 1, (s ? -1 : 1) * 0.16, g); to(P, f + 2, body.ankle, g);
      P[f + 2] += sin(PI * g) * 0.07;
      to(P, FPITCH[s], 0, g); to(P, FYAW[s], 0, g);
      to(P, k, 1, g); to(P, k + 1, 0.15, g); to(P, k + 2, 0, g);
    }
  } else {
    to(P, PX, 0, w); to(P, PZ, body.hip - 0.01, w); to(P, PITCH, 0.03, w); to(P, HPITCH, 0, w);
  }
  if (w > 0.6) ground(body, P);
}

// Each person's own way of taking things, settled once.
export function temperOf(it) {
  const kind = (it.look && it.look.kind) || "", T = it.traits;
  const team = kind === "player" || kind === "coach" || kind === "staff" ? (it.look.team ? 1 : 0) : -1;
  return { team, kind, keen: hash(it.seed * 13.1 + 0.5), lag: hash(it.seed * 7.7 + 1.5), beat: 1.9 + 1.1 * hash(it.seed * 3.3 + 2.5), side: T.free[1] ? (T.free[0] && hash(it.seed * 5.1) < 0.35 ? 0 : 1) : 0 };
}

// Whether this person joins a reaction of that size.
function joins(it, size, id) {
  const T = it.traits, r = hash(it.seed * 31 + id * 1.37);
  // More join in the bigger the play.
  let join = size >= 0.95 ? 1.1 : clamp((size - 0.2) * 1.25, 0, 0.85);
  if (T.sit) join -= 0.12;
  if (it.temper.kind === "staff") join -= 0.2;
  if (!it.watch && !it.walker) join -= 0.1;
  return r < join;
}

// The reaction this person is in, as { w, t, won, size }, or null.
const NOW = { w: 0, t: 0, won: false, size: 0 };
export function moodOf(it, S) {
  const K = it.temper;
  if (K.team < 0) return null;
  const A = S.early, Z = S.late;
  const a = A.team >= 0 && joins(it, A.size, S.id), z = Z.team >= 0 && joins(it, Z.size, S.id);
  // Whichever began first.
  const m = a && !(z && Z.since > A.since) ? A : z ? Z : null;
  if (!m) return null;
  const won = m.team === K.team;
  const t = m.since - (K.lag * (S.replay ? 0.3 : 0.45) + (it.traits.sit ? 0.12 : 0) + (won ? 0 : 0.12));
  if (t <= 0) return null;
  // Those who rose early keep going past the whistle.
  const more = m.ran;
  const hold = more + (won ? 2.6 : 3) + K.keen * 2.5 + (m.size > 0.65 ? 2 : 0);
  const w = ease(t / (won ? 0.32 : 0.5)) * (1 - ease((t - hold) / 1.1)) * m.fade;
  if (w <= 0.001) return null;
  NOW.w = w; NOW.t = t; NOW.won = won; NOW.size = m.size;
  return NOW;
}

// Lays a reaction over pose P. `w` 0..1, `t` seconds into it. Those who
// walk keep their legs under them.
export function react(it, P, won, size, w, t, id) {
  if (w <= 0.001) return;
  const f = it.f, body = f.body, T = it.traits, K = it.temper;
  const A = body.arm / 0.6, sh = abs(body.sides[0].sh[1]);
  const pick = hash(it.seed * 17 + id * 2.71), big = size >= 0.65;
  const both = T.free[0] && T.free[1], one = K.side, any = T.free[0] || T.free[1];
  const ph = t * K.beat * 2 * PI + it.seed * 20;
  const pump = sin(ph), fade = 1 - 0.6 * ease((t - 2.5) / 3);
  const meet = -(sh - 0.045 * A); // hands together before the chest

  if (T.bike) { to(P, HPITCH, won ? -0.25 : 0.3, w); return; }

  if (won) {
    let up = !T.sit;
    if (T.sit) {
      if (big && pick < 0.6 && K.kind === "player") { rise(it, P, ease(t / 0.6) * min(1, w * 1.5)); up = true; }
      else { to(P, PITCH, 0.08, w); }
    } else if (T.kneel || T.knees || T.lunge) rise(it, P, ease(t / 0.55) * min(1, w * 1.5));
    to(P, HPITCH, -0.12, w);
    to(P, ROLL, 0, w * 0.7);
    let style;
    if (K.kind !== "player") style = big ? (pick < 0.55 ? 1 : 3) : 2;
    else if (!big) style = pick < 0.55 ? 2 : pick < 0.8 ? 1 : 4;
    else style = pick < 0.32 ? 0 : pick < 0.52 ? 1 : pick < 0.7 ? 3 : pick < 0.86 ? 5 : 4;
    if (!both && (style === 2 || style === 3)) style = 1;
    if (!both && (style === 0 || style === 5) && !(f.hold && f.hold.swing)) style = 1;
    if (style === 5 && (!up || (it.walker && it.walker.len > 0))) style = 0;
    const can = (s) => T.free[s] || (f.hold && f.hold.swing && f.hold.side === s);
    if (!any && !can(one)) {
      // Both hands full: the clipboard goes up and down.
      for (let s = 0; s < 2; s++) { P[HAND[s] + 2] += (0.16 + 0.06 * pump * fade) * A * w; P[HAND[s]] += 0.05 * w; }
      P[PITCH] -= 0.06 * w; P[PZ] -= (0.02 + 0.02 * pump) * w * fade;
      return;
    }
    const k = 0.07 * A * fade;
    switch (style) {
      case 0: // both arms thrown up
        for (let s = 0; s < 2; s++) arm(P, s, 0.1 * A, (0.17 + 0.03 * pump) * A, 0.5 * A + k * pump * (s ? 1 : 0.8), w, -0.2, 1, -0.3);
        P[PITCH] -= 0.06 * w;
        if (up) P[PZ] -= (0.015 + 0.015 * pump) * w * fade;
        break;
      case 1: { // a fist pumped
        const q = 0.5 + 0.5 * sin(ph * 0.8);
        arm(P, one, mix(0.2, 0.3, q * fade) * A, 0.08 * A, mix(0.48, 0.2, q * fade) * A, w, -0.1, 0.8, -0.6);
        if (T.free[1 - one]) arm(P, 1 - one, 0.22 * A, 0.02, -0.4 * A, w, -0.8, 0.5, -0.3);
        P[TWIST] += (one ? 0.15 : -0.15) * w;
        if (up) P[PZ] -= 0.03 * q * w * fade;
        P[PITCH] += 0.06 * q * w;
        break;
      }
      case 2: case 3: { // clapping, before the chest or overhead
        const open = (0.5 - 0.5 * cos(t * (15 + K.beat * 2) + it.seed * 9)) * 0.13 * A;
        for (let s = 0; s < 2; s++) {
          if (style === 2) arm(P, s, 0.4 * A + s * 0.02, meet + open, -0.16 * A, w, 0, 0.6, -1);
          else arm(P, s, 0.24 * A + s * 0.02, meet + 0.02 + open, 0.42 * A, w, 0, 1, -0.4);
        }
        break;
      }
      case 4: // waving them on
        arm(P, one, 0.42 * A, 0.1 * A + 0.12 * A * sin(ph * 0.8) * fade, 0.3 * A, w, -0.2, 0.8, -0.6);
        if (T.free[1 - one]) arm(P, 1 - one, 0.08 * A, 0.1 * A, -0.55 * A, w, -0.9, 0.4, -0.1);
        break;
      default: { // hopping
        const hop = max(0, sin(ph * 0.85)), air = hop * 0.11 * w * (1 - ease((t - 2) / 1.5));
        for (let s = 0; s < 2; s++) { arm(P, s, 0.14 * A, 0.2 * A, 0.46 * A + k * hop, w, -0.2, 1, -0.3); P[FEET[s] + 2] += air; P[FPITCH[s]] += air * 3; }
        P[PZ] += air - max(0, -sin(ph * 0.85)) * 0.05 * w * fade;
      }
    }
    return;
  }

  // Lost it.
  const shake = sin(t * 9 + it.seed * 30) * 0.22 * (1 - ease((t - 0.8) / 1.2));
  if (T.sit || T.kneel) {
    to(P, PITCH, T.sit ? 0.6 : 0.4, w);
    to(P, HPITCH, 0.3, w);
    to(P, HYAW, shake, w);
    if (both && big && pick < 0.5) for (let s = 0; s < 2; s++) arm(P, s, 0.2 * A, -(sh - 0.1 * A), 0.12 * A, w, 0.6, 0.3, -1);
    else if (both) for (let s = 0; s < 2; s++) arm(P, s, 0.5 * A, -(sh - 0.08), -0.22 * A, w, 0, 1, -0.3);
    return;
  }
  if (T.knees) { to(P, HPITCH, 0.35, w); to(P, HYAW, shake, w); return; }
  let style = big ? floor(pick * 4) : pick < 0.4 ? 1 : pick < 0.75 ? 2 : 4;
  if ((K.kind !== "player" || (it.walker && it.walker.len > 0)) && style === 3) style = 2;
  if (T.lunge) { to(P, HPITCH, 0.45, w); to(P, HYAW, shake, w); to(P, PITCH, 0.25, w); return; }
  if (!both && (style === 0 || style === 3)) style = style === 0 && any ? 5 : 2;
  switch (style) {
    case 0: // hands on the head
      for (let s = 0; s < 2; s++) arm(P, s, 0.0, -(sh - 0.16 * A), 0.34 * A, w, 0.4, 1, 0.2);
      to(P, PITCH, -0.06 + 0.2 * ease((t - 1) / 1.5), w);
      to(P, HPITCH, -0.2 + 0.5 * ease((t - 0.8) / 1.2), w);
      to(P, HYAW, shake * 0.6, w);
      break;
    case 1: // head hangs
      for (let s = 0; s < 2; s++) if (T.free[s]) arm(P, s, 0.1 * A, 0.06 * A, -0.57 * A, w, -0.9, 0.4, -0.1);
      to(P, PITCH, 0.16, w); to(P, HPITCH, 0.5, w); to(P, HYAW, shake, w);
      P[PZ] -= 0.015 * w;
      break;
    case 2: // hands on hips, eyes on the turf
      for (let s = 0; s < 2; s++) if (T.free[s]) arm(P, s, 0.07 * A, 0.04 * A, -0.43 * A, w, -0.4, 1, 0.1);
      to(P, PITCH, 0.08, w); to(P, HPITCH, 0.42, w); to(P, HYAW, shake + (pick - 0.5) * 0.6, w);
      break;
    case 3: { // doubled over, hands on knees
      const g = ease(t / 0.7) * min(1, w * 1.3);
      P[PX] -= 0.13 * body.k * g; P[PZ] -= 0.1 * body.k * g;
      to(P, PITCH, 0.85, g); to(P, TWIST, 0, g); to(P, HPITCH, 0.15, g); to(P, HYAW, shake * 0.5, g);
      for (let s = 0; s < 2; s++) reachTo(body, P, s, P[FEET[s]] + 0.2 * body.k, P[FEET[s] + 1], body.hip * 0.6, g, -0.3, 1, 0);
      break;
    }
    case 4: { // a wave of disgust
      const q = ease((t - 0.6) / 0.45);
      if (any) arm(P, one, mix(0.42, 0.25, q) * A, mix(-0.1, 0.3, q) * A, mix(0.05, -0.4, q) * A, w, -0.3, 0.8, -0.6);
      to(P, HPITCH, 0.3, w); to(P, HYAW, (one ? 0.6 : -0.6) * q + shake * 0.5, w);
      P[TWIST] += (one ? 0.2 : -0.2) * q * w;
      break;
    }
    default: // one hand to the head
      arm(P, one, 0.02 * A, -(sh - 0.16 * A), 0.34 * A, w, 0.4, 1, 0.2);
      to(P, HPITCH, 0.3, w); to(P, HYAW, shake * 0.6, w);
  }
}
