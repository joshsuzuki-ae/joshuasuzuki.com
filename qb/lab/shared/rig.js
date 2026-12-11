// A football player's skeleton, solved from the sim's player state.
//
// World: x across the field, y downfield, z up, in yards. Body space is
// [forward, right, up] from the player's feet. A pose is a small spec (pelvis,
// torso pitch, feet and hands); knees and elbows come from two-bone IK so
// limb lengths never stretch.

export const DIM = {
  thigh: 0.47,
  shin: 0.47,
  upperArm: 0.33,
  foreArm: 0.3,
  torso: 0.56,
  hipHalf: 0.105,
  shHalf: 0.25,
  ankleZ: 0.085,
  neck: 0.06,
  head: 0.15,
};

// Body types by position: [width, depth, limb thickness, height].
const BUILD = {
  OL: [1.24, 1.42, 1.3, 1.03],
  DL: [1.2, 1.36, 1.26, 1.02],
  EDGE: [1.1, 1.14, 1.12, 1.02],
  LB: [1.08, 1.12, 1.1, 1.0],
  TE: [1.08, 1.1, 1.08, 1.03],
  FB: [1.1, 1.16, 1.12, 0.97],
  RB: [1.02, 1.08, 1.08, 0.95],
  QB: [1.0, 1.0, 1.0, 1.02],
  WR: [0.94, 0.94, 0.94, 0.99],
  CB: [0.93, 0.93, 0.94, 0.97],
  S: [0.97, 0.98, 0.98, 0.99],
};

export function buildOf(p) {
  const b = BUILD[p.pos] || BUILD.WR;
  const h = hashId(p.id);
  return { w: b[0], d: b[1], limb: b[2], h: b[3] * (0.985 + ((h % 7) / 6) * 0.03), skin: h % 6, seed: h };
}

export function hashId(id) {
  let h = 0;
  const s = String(id);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// How far the player has run lately, from the sim's own position history, so
// a frozen frame always shows the same stride.
export function gaitPhase(p) {
  const tr = p.trail;
  let d = 0;
  if (tr && tr.length > 1) for (let i = 1; i < tr.length; i++) d += Math.hypot(tr[i].x - tr[i - 1].x, tr[i].y - tr[i - 1].y);
  const sp = Math.hypot(p.vx, p.vy);
  return (hashId(p.id) % 7) + (d * Math.PI * 2) / (1.5 + sp * 0.13);
}

// What the player is doing, as a pose spec in body space.
// ctx: { state, huddle, phaseOf(p) }
export function poseFor(p, ctx) {
  const { state, huddle } = ctx;
  const phase = state.phase;
  const presnap = phase === "presnap";
  const sp = Math.hypot(p.vx, p.vy);
  const isQb = p === state.qb;
  const ball = state.ball;
  const o = {
    pelvisF: 0,
    pelvisZ: 1.0,
    pitch: 0.06,
    twist: 0,
    headPitch: 0,
    headYaw: 0,
    feet: [[0, -0.13, DIM.ankleZ], [0, 0.13, DIM.ankleZ]],
    hands: [null, null],
    fall: 0,
    kind: "stand",
  };
  if (p.down > 0) {
    o.fall = 1.45;
    o.kind = "down";
    return o;
  }
  if (ctx.fallers && ctx.fallers.has(p.id)) {
    o.fall = clamp((ctx.deadFor - 0.05) * 4.2, 0, 1.45);
    o.kind = "down";
    return o;
  }

  if (presnap && sp < 0.6) {
    if (huddle && p.side === "O") {
      if (isQb) {
        // Facing his huddle, leaning in to give them the call.
        o.kind = "huddleQb";
        o.pelvisZ = 0.95;
        o.pitch = 0.34;
        o.feet = [[0.02, -0.17, DIM.ankleZ], [-0.02, 0.17, DIM.ankleZ]];
        o.hands = [[0.3, -0.12, 0.98], [0.3, 0.12, 0.98]];
      } else {
        // Bent at the waist, hands on the knees.
        o.kind = "huddle";
        o.pelvisF = -0.14;
        o.pelvisZ = 0.9;
        o.pitch = 0.78;
        o.headPitch = -0.5;
        o.feet = [[0, -0.2, DIM.ankleZ], [0, 0.2, DIM.ankleZ]];
        o.hands = [[0.16, -0.2, 0.58], [0.16, 0.2, 0.58]];
      }
      return o;
    }
    if (huddle && p.side === "D") {
      // The defense waits on the call: standing tall, hands on hips.
      o.kind = "wait";
      o.pelvisZ = 1.0;
      o.pitch = 0.05;
      o.feet = [[0.02, -0.16, DIM.ankleZ], [-0.02, 0.16, DIM.ankleZ]];
      o.hands = [[0.05, -0.2, 1.06], [0.05, 0.2, 1.06]];
      return o;
    }
    const uc = isQb && p.y > state.los - 2.2;
    const onLine = p.pos === "OL" || p.pos === "DL" || (p.pos === "EDGE" && Math.abs(p.y - state.los) < 1.6);
    if (onLine) {
      // Three-point stance: flat back, one hand down, eyes up.
      o.kind = "three";
      o.pelvisF = -0.3;
      o.pelvisZ = 0.72;
      o.pitch = 1.22;
      o.headPitch = -0.95;
      const s = hashId(p.id) % 2 ? 1 : -1;
      o.feet = [[-0.34 - (s < 0 ? 0.12 : 0), -0.24, DIM.ankleZ], [-0.34 - (s > 0 ? 0.12 : 0), 0.24, DIM.ankleZ]];
      const down = [0.36, s * 0.14, 0.05];
      const rest = [-0.02, -s * 0.27, 0.56];
      o.hands = s > 0 ? [rest, down] : [down, rest];
      if (p.pos === "OL" && p.label === "C") {
        o.hands = [[0.4, -0.05, 0.1], [0.4, 0.05, 0.1]];
      }
    } else if (isQb && uc) {
      o.kind = "qbUnder";
      o.pelvisF = -0.12;
      o.pelvisZ = 0.86;
      o.pitch = 0.52;
      o.headPitch = -0.4;
      o.feet = [[0, -0.2, DIM.ankleZ], [0, 0.2, DIM.ankleZ]];
      o.hands = [[0.42, -0.03, 0.74], [0.42, 0.04, 0.72]];
    } else if (isQb) {
      o.kind = "qbGun";
      o.pelvisZ = 0.93;
      o.pitch = 0.2;
      o.feet = [[0.04, -0.2, DIM.ankleZ], [-0.04, 0.2, DIM.ankleZ]];
      o.hands = [[0.34, -0.09, 1.08], [0.34, 0.09, 1.08]];
    } else if (p.pos === "RB" || p.pos === "FB") {
      o.kind = "rb";
      o.pelvisF = -0.1;
      o.pelvisZ = 0.86;
      o.pitch = 0.55;
      o.headPitch = -0.4;
      o.feet = [[0, -0.2, DIM.ankleZ], [0, 0.2, DIM.ankleZ]];
      o.hands = [[0.18, -0.19, 0.62], [0.18, 0.19, 0.62]];
    } else if (p.side === "O") {
      // Receiver's two-point stance: staggered feet, weight forward.
      o.kind = "wr";
      const s = p.x < state.ballX ? 1 : -1;
      o.pelvisF = -0.02;
      o.pelvisZ = 0.92;
      o.pitch = 0.42;
      o.headPitch = -0.3;
      o.feet = [[s > 0 ? -0.26 : 0.22, -0.12, DIM.ankleZ], [s > 0 ? 0.22 : -0.26, 0.12, DIM.ankleZ]];
      o.hands = [[0.2, -0.2, 0.86], [0.2, 0.2, 0.86]];
    } else if (p.pos === "LB" || p.pos === "EDGE") {
      o.kind = "lb";
      o.pelvisF = -0.08;
      o.pelvisZ = 0.88;
      o.pitch = 0.46;
      o.headPitch = -0.35;
      o.feet = [[0, -0.22, DIM.ankleZ], [0, 0.22, DIM.ankleZ]];
      o.hands = [[0.26, -0.2, 0.9], [0.26, 0.2, 0.9]];
    } else {
      // Defensive back: knees bent, arms loose in front.
      o.kind = "db";
      const s = hashId(p.id) % 2 ? 1 : -1;
      o.pelvisF = -0.05;
      o.pelvisZ = 0.9;
      o.pitch = 0.38;
      o.headPitch = -0.28;
      o.feet = [[s * 0.1, -0.17, DIM.ankleZ], [-s * 0.1, 0.17, DIM.ankleZ]];
      o.hands = [[0.2, -0.2, 0.9], [0.2, 0.2, 0.9]];
    }
    return o;
  }

  // Moving, or the play is live.
  const F = [Math.cos(p.facing), Math.sin(p.facing)];
  const R = [Math.sin(p.facing), -Math.cos(p.facing)];
  let sF = 1;
  let sR = 0;
  if (sp > 0.3) {
    sF = (p.vx * F[0] + p.vy * F[1]) / sp;
    sR = (p.vx * R[0] + p.vy * R[1]) / sp;
  }
  const speed = phase === "dead" && !ctx.replay ? sp * Math.max(0, 1 - (ctx.deadFor || 0) * 2.5) : sp;
  const amp = clamp(speed * 0.056, 0, 0.52);
  const ampN = amp / 0.52;
  const ph = ctx.phaseOf ? ctx.phaseOf(p) : 0;
  o.kind = amp > 0.03 ? "run" : "stand";
  o.pelvisZ = 0.99 - amp * 0.16;
  o.pitch = 0.1 + Math.min(0.32, speed * 0.034) * Math.max(0.35, sF);
  o.pelvisF = -0.03;
  const armSwing = [];
  for (const side of [-1, 1]) {
    const phs = ph + (side > 0 ? Math.PI : 0);
    const swing = Math.sin(phs) * amp;
    // The recovering leg folds up behind, then drives the knee through.
    const lift = Math.max(0, Math.cos(phs)) * (0.1 + amp * 0.75) * (ampN > 0 ? 1 : 0) * Math.min(1, ampN * 3);
    const f = sF * swing * 1.15 - (sF > 0 ? lift * 0.25 : 0);
    const r = side * (0.12 - 0.03 * ampN) + sR * swing * 1.1;
    o.feet[side > 0 ? 1 : 0] = [f, r, DIM.ankleZ + lift];
    armSwing.push(-Math.sin(phs));
  }
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    const u = armSwing[i] * Math.min(1, 0.25 + ampN);
    // Elbows bent near ninety degrees, hands pumping cheek to hip.
    o.hands[i] = [0.1 + 0.3 * u, side * (0.27 - 0.07 * Math.max(0, u)), 1.24 + 0.22 * u - (1 - Math.min(1, ampN * 2)) * 0.1];
  }
  if (amp < 0.04) {
    o.hands = [[0.14, -0.22, 0.95], [0.14, 0.22, 0.95]];
    o.pelvisZ = 0.95;
    o.pitch = 0.2;
    o.feet = [[0.05, -0.17, DIM.ankleZ], [-0.05, 0.17, DIM.ankleZ]];
  }

  if (phase === "presnap") return o;
  const ti = state.throwInfo;
  const since = ti && isQb ? state.t - ti.t : 99;
  const carrying = state.carrier === p.id || (isQb && !state.carrier && ball.state === "held");
  if (isQb && since >= 0 && since < 0.5 && !ti.throwaway) {
    // Release, then the follow-through: chest to the target, throwing hand
    // finishing across the body, back foot coming through.
    const k = clamp(since / 0.1, 0, 1);
    const f = clamp((since - 0.1) / 0.4, 0, 1);
    o.kind = "throw";
    o.pelvisZ = 0.97;
    o.pitch = 0.16 + 0.22 * Math.max(k * (1 - f), f);
    o.twist = -0.5 + 0.9 * k + 0.25 * f;
    o.feet = [[0.34, -0.12, DIM.ankleZ], [-0.3 + 0.28 * f, 0.15, DIM.ankleZ + 0.06 * f]];
    const hand = since < 0.1 ? [-0.1 + k * 0.62, 0.24 - k * 0.04, 1.98 - k * 0.1] : [0.52 - f * 0.12, 0.2 - f * 0.5, 1.88 - f * 0.95];
    o.hands = [[0.2 - f * 0.1, -0.24, 1.22 - f * 0.12], hand];
  } else if (carrying && isQb && !state.carrier && !state.qbRunner && sp < 4.5) {
    // In the pocket: ball high in both hands, shoulders turned to throw.
    o.kind = "pocket";
    o.pitch = Math.max(0.12, o.pitch * 0.7);
    o.hands = [[0.2, 0.0, 1.36], [0.16, 0.1, 1.4]];
    o.twist = -0.35;
  } else if (carrying) {
    o.kind = "carry";
    o.hands[1] = [0.18, 0.17, 1.14];
  } else if (ball.state === "air" && ti && ti.targetId === p.id && Math.hypot(ball.x - p.x, ball.y - p.y) < 5) {
    // Hands to the ball.
    o.kind = "catch";
    const up = clamp(ball.z || 1.5, 1.1, 2.5);
    const bx = ball.x - p.x;
    const by = ball.y - p.y;
    const bd = Math.hypot(bx, by) || 1;
    const reach = Math.min(0.5, bd);
    const bf = ((bx * F[0] + by * F[1]) / bd) * reach;
    const br = ((bx * R[0] + by * R[1]) / bd) * reach;
    o.hands = [[bf + 0.05, br - 0.09, up], [bf + 0.05, br + 0.09, up]];
    o.headYaw = Math.atan2(br, Math.max(0.1, bf));
  } else if (p.status === "blocking" || (p.pos === "OL" && phase === "live") || (p.pos === "OL" && phase === "air")) {
    // Pass set: wide base, hips down, hands inside.
    o.kind = "block";
    o.pelvisF = -0.1;
    o.pelvisZ = 0.84;
    o.pitch = 0.36;
    o.headPitch = -0.2;
    o.feet = [[0.12, -0.24, DIM.ankleZ], [-0.16, 0.24, DIM.ankleZ]];
    o.hands = [[0.48, -0.13, 1.2], [0.48, 0.13, 1.2]];
  } else if ((p.pos === "DL" || p.pos === "EDGE" || p.rush) && (phase === "live" || phase === "air") && p.rush) {
    o.kind = "rush";
    o.pelvisZ = Math.min(o.pelvisZ, 0.88);
    o.pitch = Math.max(o.pitch, 0.5);
    o.headPitch = -0.3;
    o.hands = [[0.5, -0.15, 1.18], [0.46, 0.17, 1.3]];
  }
  return o;
}

function ik(out, a, b, l1, l2, hx, hy, hz) {
  let dx = b[0] - a[0];
  let dy = b[1] - a[1];
  let dz = b[2] - a[2];
  let d = Math.hypot(dx, dy, dz) || 1e-6;
  const max = (l1 + l2) * 0.999;
  if (d > max) {
    const k = max / d;
    b[0] = a[0] + dx * k;
    b[1] = a[1] + dy * k;
    b[2] = a[2] + dz * k;
    dx *= k;
    dy *= k;
    dz *= k;
    d = max;
  }
  const ux = dx / d;
  const uy = dy / d;
  const uz = dz / d;
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  // Bend direction: the hint, made perpendicular to the limb.
  const dot = hx * ux + hy * uy + hz * uz;
  let px = hx - dot * ux;
  let py = hy - dot * uy;
  let pz = hz - dot * uz;
  const pl = Math.hypot(px, py, pz) || 1e-6;
  px /= pl;
  py /= pl;
  pz /= pl;
  out[0] = a[0] + ux * along + px * h;
  out[1] = a[1] + uy * along + py * h;
  out[2] = a[2] + uz * along + pz * h;
}

// Solves a pose into world-space joints. `scale` oversizes the figure about
// its feet (phones draw players a little beyond true size).
export function solve(o, p, build, scale = 1) {
  const k = scale * build.h;
  const cf = Math.cos(p.facing);
  const sf = Math.sin(p.facing);
  const fallC = Math.cos(o.fall);
  const fallS = Math.sin(o.fall);
  // Body [f, r, z] to world.
  const W = (f, r, z) => {
    if (o.fall) {
      const ff = f * fallC + z * fallS;
      z = Math.max(0.06, -f * fallS + z * fallC);
      f = ff;
    }
    return [p.x + (f * cf + r * sf) * k, p.y + (f * sf - r * cf) * k, z * k];
  };
  const dir = (f, r, z) => {
    if (o.fall) {
      const ff = f * fallC + z * fallS;
      z = -f * fallS + z * fallC;
      f = ff;
    }
    return [f * cf + r * sf, f * sf - r * cf, z];
  };
  const sinP = Math.sin(o.pitch);
  const cosP = Math.cos(o.pitch);
  const ct = Math.cos(o.twist);
  const st = Math.sin(o.twist);
  const J = {};
  const hipW = DIM.hipHalf * (0.9 + build.w * 0.1);
  const shW = DIM.shHalf * build.w;
  J.pelvis = W(o.pelvisF, 0, o.pelvisZ);
  const cF = o.pelvisF + sinP * DIM.torso;
  const cZ = o.pelvisZ + cosP * DIM.torso;
  J.chest = W(cF, 0, cZ);
  J.spine = dir(sinP, 0, cosP);
  // Shoulders turn about the spine by `twist` (positive brings the right
  // shoulder forward).
  const rf = st * cosP;
  const rz = -st * sinP;
  J.right = dir(rf, ct, rz);
  J.hipRight = dir(0, 1, 0);
  J.fwd = dir(cosP * ct, -st, -sinP * ct);
  J.neck = W(cF + sinP * DIM.neck, 0, cZ + cosP * DIM.neck);
  const ha = o.pitch + o.headPitch;
  const hF = cF + sinP * DIM.neck + Math.sin(ha) * DIM.head;
  const hZ = cZ + cosP * DIM.neck + Math.cos(ha) * DIM.head;
  J.head = W(hF, 0, hZ);
  J.headUp = dir(Math.sin(ha), 0, Math.cos(ha));
  const cy = Math.cos(o.headYaw);
  const sy = Math.sin(o.headYaw);
  J.headFwd = dir(Math.cos(ha) * cy, sy, -Math.sin(ha) * cy);
  J.legs = [];
  J.arms = [];
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    const hip = W(o.pelvisF, side * hipW, o.pelvisZ - 0.02);
    const ft = o.feet[i];
    const ankle = W(ft[0], ft[1] * (0.9 + build.w * 0.1), ft[2]);
    const knee = [0, 0, 0];
    const hint = dir(1, side * 0.22, 0.25);
    ik(knee, hip, ankle, DIM.thigh * k, DIM.shin * k, hint[0], hint[1], hint[2]);
    // Toes point forward and drop when the foot is off the ground.
    const lift = Math.max(0, ft[2] - DIM.ankleZ);
    const toe = W(ft[0] + 0.15 - lift * 0.1, ft[1] * (0.9 + build.w * 0.1) + side * 0.02, Math.max(0.035, ft[2] - 0.05 - lift * 0.35));
    J.legs.push({ hip, knee, ankle, toe });

    const sh = W(cF + rf * side * shW - sinP * 0.03, side * shW * ct, cZ + rz * side * shW - cosP * 0.03);
    const hd = o.hands[i];
    let hand;
    if (hd) hand = W(hd[0], hd[1] * (0.85 + build.w * 0.15), hd[2]);
    else hand = W(cF + 0.06, side * (shW + 0.05), cZ - 0.6);
    const elbow = [0, 0, 0];
    const eh = dir(-0.75, side * 0.55, -0.5);
    ik(elbow, sh, hand, DIM.upperArm * k, DIM.foreArm * k, eh[0], eh[1], eh[2]);
    J.arms.push({ sh, elbow, hand });
  }
  J.k = k;
  return J;
}

// Where the ball sits in a carrier's hands, in world space.
export function ballInHands(J, o) {
  const a = J.arms[0].hand;
  const b = J.arms[1].hand;
  if (o.kind === "pocket" || o.kind === "qbGun" || o.kind === "qbUnder" || o.kind === "huddleQb") return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 + 0.02];
  return [b[0], b[1], b[2] + 0.03];
}
