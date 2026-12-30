// More ways of standing, kneeling and sitting, made at load from the
// figures in people.bin. They share those figures' meshes, so they cost
// nothing to download or hold. No drawing here.
import { B, PX, PY, PZ, PITCH, TWIST, ROLL, HYAW, HPITCH, HAND, ELBOW, FEET, KNEE, FPITCH, FYAW, solve, solved, skinInto, handAt, chain } from "./rig.js";
import { arm, ground } from "./react.js";

const { abs } = Math;

// The same pose with left and right changed over.
export function mirror(P, legsOnly = false) {
  const swap = (a, b, n) => { for (let i = 0; i < n; i++) { const v = P[a + i]; P[a + i] = P[b + i]; P[b + i] = v; } };
  swap(FEET[0], FEET[1], 3); swap(KNEE[0], KNEE[1], 3); swap(FPITCH[0], FPITCH[1], 1); swap(FYAW[0], FYAW[1], 1);
  P[FEET[0] + 1] *= -1; P[FEET[1] + 1] *= -1; P[FYAW[0]] *= -1; P[FYAW[1]] *= -1;
  if (legsOnly) return P;
  swap(HAND[0], HAND[1], 3); swap(ELBOW[0], ELBOW[1], 3);
  P[PY] *= -1; P[TWIST] *= -1; P[ROLL] *= -1; P[HYAW] *= -1;
  return P;
}

// Carries a pose from one body onto another.
function carry(from, to) {
  const P = Float32Array.from(from.pose), a = from.body, b = to.body;
  if (a === b) return P;
  const k = b.hip / a.hip, r = b.arm / a.arm, wide = abs(b.sides[0].sh[1]) - abs(a.sides[0].sh[1]) * r;
  for (let i = PX; i <= PZ; i++) P[i] *= k;
  for (let s = 0; s < 2; s++) {
    for (let i = 0; i < 3; i++) { P[HAND[s] + i] *= r; P[FEET[s] + i] *= k; }
    if (P[HAND[s] + 1] < 0) P[HAND[s] + 1] -= wide;
  }
  return P;
}

// Hands, in units of an arm 0.6 long: [x, y, z, elbow x, y, z].
const ARMS = {
  hang: [0.08, 0.1, -0.55, -0.9, 0.4, -0.08],
  hip: [0.07, 0.05, -0.42, -0.36, 0.93, 0.05],
  front: [0.25, -0.16, -0.43, -0.66, 0.5, -0.55],
  back: [-0.2, -0.2, -0.47, -0.8, 0.5, -0.2],
  pads: [0.17, -0.1, -0.2, -0.1, 0.45, -0.9],
  crown: [0.0, -0.13, 0.31, 0.3, 1, 0.1],
  ear: [0.03, -0.07, 0.1, 0.96, 0.28, -0.1],
  across: [0.27, -0.3, -0.3, 0.1, 0.75, -0.65],
  chin: [0.24, -0.17, 0.06, 0.2, 0.15, -0.97],
};

export function addPoses(figs) {
  const make = (name, base, from, edit, o = {}) => {
    const b = figs[base], src = figs[from || base];
    if (!b || !src || !b.body) return null;
    const body = b.body, P = carry(src, b), A = body.arm / 0.6, K = body.k;
    const big = b.m[0] === figs.p_stand2?.m[0] ? 1 : 0;
    const kit = name[0] === "p";
    const put = (s, which) => {
      const [x, y, z, ex, ey, ez] = ARMS[which];
      const girth = big ? 0.06 : kit ? 0 : -0.03;
      const inward = y < 0 ? (kit ? 0 : 0.03) : 0;
      arm(P, s, (x + (x > 0.15 ? girth : x < 0 ? -girth : 0)) * A, (y + inward + (big && y >= 0 ? 0.04 : 0)) * A, z * A, 1, ex, ey, ez);
    };
    const both = (which) => { put(0, which); put(1, which); };
    const foot = (s, x, y, lift = 0, yaw = 0.15, pitch = 0) => {
      const sg = s ? -1 : 1;
      P[FEET[s]] = x * K; P[FEET[s] + 1] = sg * y * K; P[FEET[s] + 2] = body.ankle + lift * K;
      P[FYAW[s]] = sg * yaw; P[FPITCH[s]] = pitch;
    };
    const knee = (s, x, y, z) => P.set([x, y, z], KNEE[s]);
    const upright = () => {
      P[PX] = P[PY] = P[PITCH] = P[TWIST] = P[ROLL] = P[HYAW] = P[HPITCH] = 0; P[PZ] = body.hip;
      for (let s = 0; s < 2; s++) { foot(s, s ? -0.03 : 0.03, 0.15); knee(s, 1, 0.15, 0); }
    };
    // Weight on one leg, the other eased out.
    const lean = (s) => {
      const sg = s ? -1 : 1;
      foot(s, -0.02, 0.1, 0, 0.12); foot(1 - s, 0.13, 0.21, 0, 0.4);
      knee(1 - s, 1, 0.35, 0);
      P[PY] = sg * 0.05 * K; P[ROLL] = -sg * 0.05; P[PZ] = body.hip - 0.015;
    };
    const wide = (w = 0.25, st = 0.04) => { foot(0, st, w, 0, 0.3); foot(1, -st, w, 0, 0.3); knee(0, 1, 0.3, 0); knee(1, 1, 0.3, 0); };
    const split = (d = 0.16) => { foot(0, d, 0.16, 0, 0.1); foot(1, -d, 0.17, 0, 0.45); };
    const to = (s, x, y, z, ex = -0.3, ey = 0.6, ez = -0.7) => { handAt(body, P, s, x, y, z); P.set([ex, ey, ez], ELBOW[s]); };
    const joint = (j) => { solve(body, P); return [solved.W[j * 3], solved.W[j * 3 + 1], solved.W[j * 3 + 2]]; };
    edit({ P, A, K, body, big, put, both, foot, knee, upright, lean, wide, split, to, joint });
    if (o.mirror) mirror(P, !!src.hold);
    if (P[PZ] > body.hip * 0.8) ground(body, P);

    const f = { ...b, name, pose: P, move: o.move || src.move, hold: src.hold, traits: null, more: o.traits || null, made: true };
    f.ends = new Float64Array(12);
    solve(body, P, f.ends);
    f.joints = Float32Array.from(solved.W);
    f.rest = Float32Array.from(src.rest);
    skinInto(body, f.rest);
    f.hip = [P[PX], P[PY], P[PZ] - 0.03];
    f.head = [f.joints[B.head * 3], f.joints[B.head * 3 + 1], f.joints[B.head * 3 + 2] - 0.03];
    if (f.hold) {
      const h = f.hold, H = new Float64Array(12);
      if (h.swing) chain(H, 0, f.rest, (h.side ? B.fore_r : B.fore_l) * 12, h.back, 0);
      else {
        chain(H, 0, f.rest, B.chest * 12, h.back, 0);
        for (let r = 0; r < 3; r++) H[r * 4 + 3] += f.ends[h.side * 3 + r] - (H[r * 4] * h.wrist[0] + H[r * 4 + 1] * h.wrist[1] + H[r * 4 + 2] * h.wrist[2] + H[r * 4 + 3]);
      }
      f.rest.set(H, B.held * 12);
      // A monopod's foot follows the camera forward or back.
      if (h.foot) f.hold = { ...h, plant: H[3] + (H[0] * h.mid[0] + H[1] * h.mid[1] + H[2] * h.mid[2]) - h.mid[0] };
      if (f.hold.plant) f.rest[B.plant * 12 + 3] = f.hold.plant;
    }
    figs[name] = f;
    return f;
  };
  const IDLE = [1, 1, 1, 0], CALM = [0.6, 1, 0.7, 0];

  // ---- players on their feet. Bodies: a = p_stand, b = p_stand2 (big), c = p_hips.
  const A_ = "p_stand", B_ = "p_stand2", C_ = "p_hips";
  make("p_lean", A_, A_, (q) => { q.upright(); q.lean(1); q.put(1, "hip"); q.put(0, "hang"); q.P[HYAW] = 0.2; }, { move: CALM });
  make("p_lean2", C_, C_, (q) => { q.upright(); q.lean(0); q.put(0, "hip"); q.put(1, "hang"); }, { move: CALM });
  make("p_lean3", B_, B_, (q) => { q.upright(); q.lean(1); q.put(1, "pads"); q.put(0, "hang"); q.P[TWIST] = 0.12; }, { move: CALM });
  make("p_pads", C_, C_, (q) => { q.upright(); q.wide(0.2); q.both("pads"); }, { move: IDLE });
  make("p_pads2", B_, B_, (q) => { q.upright(); q.split(0.1); q.both("pads"); }, { move: IDLE });
  make("p_crown", A_, A_, (q) => { q.upright(); q.wide(0.19); q.both("crown"); q.P[PITCH] = -0.04; }, { move: [0.6, 0.7, 0.6, 0] });
  make("p_crown2", B_, B_, (q) => { q.upright(); q.lean(0); q.put(1, "crown"); q.put(0, "hip"); }, { move: CALM });
  make("p_back", C_, C_, (q) => { q.upright(); q.wide(0.2); q.both("back"); q.P[PITCH] = -0.03; }, { move: IDLE });
  make("p_back2", A_, A_, (q) => { q.upright(); q.split(0.12); q.both("back"); }, { move: IDLE });
  make("p_wide", B_, B_, (q) => { q.upright(); q.wide(0.27); q.both("hip"); q.P[PITCH] = 0.08; }, { move: IDLE });
  make("p_wide2", B_, "p_cross2", (q) => { q.wide(0.24, 0.08); q.P[TWIST] = -0.15; }, { move: IDLE });
  make("p_chin", A_, A_, (q) => { q.upright(); q.lean(1); q.put(0, "across"); q.put(1, "chin"); }, { move: CALM });
  make("p_ready", A_, A_, (q) => {
    q.upright(); q.split(0.2); q.P[PZ] -= 0.06; q.P[PITCH] = 0.22; q.P[HPITCH] = -0.1;
    for (let s = 0; s < 2; s++) arm(q.P, s, 0.3 * q.A, 0.02, -0.46 * q.A, 1, -0.5, 0.7, -0.4);
  }, { move: [0.7, 1, 0.6, 0] });
  make("p_ready2", B_, B_, (q) => {
    q.upright(); q.wide(0.28, 0.02); q.P[PZ] -= 0.14; q.P[PX] = -0.1; q.P[PITCH] = 0.5; q.P[HPITCH] = -0.22;
    for (let s = 0; s < 2; s++) { const k = q.joint(s ? B.shin_r : B.shin_l); q.to(s, k[0] + 0.02, k[1] * 0.95, k[2] + 0.12, -0.2, 1, 0); }
  }, { move: [0.4, 0.6, 0.3, 0], traits: { knees: true } });
  make("p_knees2", B_, "p_knees", (q) => { for (let s = 0; s < 2; s++) q.P[HAND[s]] += 0.05; }, { traits: { knees: true } });
  make("p_knees3", A_, "p_knees", () => {}, { mirror: true, traits: { knees: true } });
  make("p_kneel2", C_, "p_kneel", (q) => { q.P[PITCH] = 0.3; q.P[HPITCH] = -0.12; q.put(1, "hip"); }, { mirror: true });
  make("p_kneel3", B_, "p_kneel", (q) => { q.P[PITCH] = 0.08; q.put(1, "hip"); });
  make("p_kneel4", "p_bare2", "p_kneel", (q) => { q.both("across"); q.P[HAND[1]] += 0.04; q.P[HAND[1] + 2] += 0.04; q.P[PITCH] = 0.05; }, { mirror: true });
  make("p_talk2", B_, "p_talk", (q) => { q.put(0, "hip"); q.P[HAND[1]] += 0.06; });
  make("p_talk3", "p_bare2", "p_talk", (q) => { q.lean(0); });
  make("p_clap3", A_, "p_clap", (q) => { q.split(0.12); });
  make("p_point", C_, "p_talk", (q) => { q.upright(); q.split(0.14); q.put(0, "hip"); arm(q.P, 1, 0.54 * q.A, 0.1 * q.A, -0.08 * q.A, 1, -0.3, 0.6, -0.7); q.P[TWIST] = -0.15; }, { move: [0.8, 0.6, 1, 4] });
  make("p_lunge", A_, A_, (q) => {
    // A kicker loosening up.
    q.upright(); q.P[PZ] = q.body.hip - 0.36; q.P[PITCH] = 0.06; q.P[PX] = 0.04;
    q.foot(0, 0.46, 0.15, 0, 0.05); q.foot(1, -0.6, 0.15, 0.04, 0.1, 1.0);
    q.knee(0, 1, 0.1, 0.3); q.knee(1, 0.7, 0.05, -0.7);
    q.both("hip");
  }, { move: [0, 1, 0.4, 0], traits: { lunge: true, stand: false } });

  // Bareheaded.
  make("p_bare6", "p_bare3", "p_cross2", (q) => { q.wide(0.23); });
  make("p_bare7", "p_bare5", C_, (q) => { q.upright(); q.lean(1); q.put(1, "crown"); q.put(0, "hip"); }, { move: CALM });
  make("p_bare8", "p_bare2", A_, (q) => { q.upright(); q.split(0.1); q.both("pads"); });
  make("p_bare9", "p_bare3", B_, (q) => { q.upright(); q.lean(0); q.put(0, "hip"); q.put(1, "hang"); }, { move: CALM });
  make("p_carry", "p_bare", "p_bare", (q) => { q.lean(0); q.put(0, "hip"); });
  make("p_carry2", "p_bare4", "p_bare4", (q) => { q.wide(0.22); q.put(0, "pads"); });
  make("p_carry3", "p_bare", "p_bare", (q) => { q.split(0.12); q.put(0, "crown"); });

  // ---- on the bench
  make("p_sit6", B_, "p_sit", (q) => { for (let s = 0; s < 2; s++) { q.P[HAND[s]] += 0.04; q.P[FEET[s] + 1] *= 1.2; } });
  make("p_sit7", C_, "p_sit4", (q) => { q.P[FEET[0]] += 0.12; q.P[FPITCH[0]] = -0.3; q.P[PITCH] = -0.14; });
  make("p_sit8", "p_bare3", "p_sit3", (q) => { q.P[TWIST] = 0.25; q.P[HYAW] = 0.3; });
  make("p_sit9", A_, "p_sit2", (q) => {
    // An arm along the back of the bench.
    q.P[PITCH] = -0.16; q.P[TWIST] = -0.1;
    q.to(0, -0.3, 0.76, 1.12, -0.6, 0.5, 0.6);
  });
  make("p_sit10", "p_bare5", "p_sit", (q) => { q.P[PITCH] = 0.68; q.P[HPITCH] = 0.3; for (let s = 0; s < 2; s++) q.to(s, 0.62, s ? -0.06 : 0.06, 0.5, 0.1, 1, -0.2); }, { move: [0, 0.4, 0.2, 0] });
  make("p_sit11", "p_bare2", "p_sit2", (q) => {
    q.P[PITCH] = -0.1; q.P[HYAW] = 0;
    for (let s = 0; s < 2; s++) arm(q.P, s, -0.02, -0.12 * q.A, 0.26 * q.A, 1, 0.2, 1, 0.1);
  }, { move: [0, 0.6, 0.3, 0] });

  // ---- coaches and staff
  make("c_back", "c_cross", "c_nod", (q) => { q.upright(); q.wide(0.18); q.both("back"); }, { move: IDLE });
  make("c_ear", "c_nod", "c_nod", (q) => { q.upright(); q.lean(0); q.put(1, "ear"); q.put(0, "hip"); q.P[HPITCH] = 0.1; }, { move: [0.6, 0.8, 0.8, 0] });
  make("c_ear2", "c_cross", "c_nod", (q) => { q.upright(); q.split(0.1); q.put(0, "ear"); q.put(1, "hang"); q.P[HPITCH] = 0.12; }, { move: [0.6, 0.8, 0.8, 0] });
  make("c_lean", "c_hips", "c_nod", (q) => { q.upright(); q.lean(1); q.put(1, "hip"); q.put(0, "hang"); }, { move: CALM });
  make("c_cross2", "c_nod", "c_cross", (q) => { q.wide(0.2); }, { mirror: true });
  make("c_cross3", "c_talk", "c_cross", (q) => { q.lean(0); });
  make("c_hips2", "c_cross", "c_hips", (q) => { q.split(0.12); q.P[PITCH] = 0.06; });
  make("c_chin2", "c_talk", "c_chin", () => {}, { mirror: true });
  make("c_talk2", "c_hips", "c_talk", (q) => { q.put(0, "hip"); });
  make("c_front", "c_hips", "s_front", (q) => { q.wide(0.19); });
  make("s_hips", "s_front", "c_hips", (q) => { q.lean(1); q.put(0, "hang"); });
  make("s_cross2", "s_front", "c_cross", () => {}, { mirror: true });
  make("s_hips2", "s_cross", "c_hips", (q) => { q.wide(0.17); });
  make("s_lean", "s_cross", "c_nod", (q) => { q.upright(); q.lean(0); q.put(0, "hip"); q.put(1, "hang"); });
  make("s_back", "s_pocket", "c_nod", (q) => { q.upright(); q.wide(0.18); q.both("back"); });
  make("s_talk", "s_front", "c_talk", () => {});

  // ---- photographers. The upper body keeps its grip on the camera.
  const sitOn = (q, z, fwd = 0.4, w = 0.22) => {
    q.P[PX] = -0.05; q.P[PZ] = z;
    for (let s = 0; s < 2; s++) { q.foot(s, fwd - s * 0.06, w, 0, 0.3); q.knee(s, 0.8, 0.35, 0.5); }
  };
  const crouch = (q) => {
    q.P[PX] = -0.1; q.P[PZ] = 0.5 * q.K; q.P[PITCH] = 0.24; q.P[HPITCH] = -0.02;
    for (let s = 0; s < 2; s++) { q.foot(s, 0.08 - s * 0.1, 0.24, 0, 0.4); q.knee(s, 0.8, 0.6, 0.3); }
  };
  const standUp = (q, drop = 0) => { q.upright(); q.P[PZ] -= drop; q.P[PITCH] = 0.06 + drop * 0.4; q.P[HPITCH] = 0.04; q.split(0.14); };
  make("f_kneel6", "f_kneel", "f_kneel", (q) => { q.P[PZ] -= 0.1; q.P[PX] -= 0.1; q.P[FEET[0]] += 0.08; }, { mirror: true });
  make("f_kneel7", "f_kneel3", "f_kneel3", () => {}, { mirror: true });
  make("f_kneel8", "f_kneel4", "f_kneel4", (q) => { q.P[PZ] -= 0.08; q.P[PX] -= 0.08; }, { mirror: true });
  make("f_kneel9", "f_kneel2", "f_kneel2", () => {}, { mirror: true });
  make("f_stool", "f_kneel", "f_kneel", (q) => { sitOn(q, 0.56); });
  make("f_stool2", "f_kneel4", "f_kneel4", (q) => { sitOn(q, 0.55, 0.36, 0.18); });
  make("f_stool3", "f_kneel5", "f_kneel5", (q) => { sitOn(q, 0.56, 0.42, 0.2); q.P[PITCH] = 0.25; q.P[HPITCH] = 0.3; });
  make("f_squat", "f_kneel2", "f_kneel2", crouch);
  make("f_up", "f_kneel2", "f_kneel2", (q) => standUp(q, 0.02));
  make("f_up2", "f_kneel2", "f_kneel2", (q) => { standUp(q, 0.2); q.wide(0.26, 0.08); });
  make("f_up3", "f_kneel3", "f_kneel3", (q) => { standUp(q, 0.22); q.wide(0.27, 0.06); });
  make("f_stand2", "f_stand", "f_stand", (q) => { q.P[PZ] -= 0.1; q.P[PITCH] = 0.1; q.wide(0.26, 0.1); }, { mirror: true });
  make("f_check", "f_wait", "f_wait", (q) => {
    // Looking over the last shots.
    q.lean(0); q.P[HPITCH] = 0.4;
    for (let s = 0; s < 2; s++) { q.P[HAND[s]] += 0.1; q.P[HAND[s] + 2] += 0.2; }
  }, { move: [0.6, 0.3, 0.4, 0] });
  make("f_check2", "f_kneel5", "f_kneel5", (q) => {
    q.P[HPITCH] = 0.4; q.P[PITCH] = 0.2;
    for (let s = 0; s < 2; s++) { q.P[HAND[s]] -= 0.02; q.P[HAND[s] + 2] += 0.16; }
  }, { mirror: true, move: [0.2, 0.3, 0.4, 0] });
  make("f_wait2", "f_wait", "f_wait", (q) => { q.lean(1); q.P[TWIST] = 0.2; });
  return figs;
}
