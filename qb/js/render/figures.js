import { project } from "./camera.js";
import { bendPose, waitsInStance, ballAt } from "./body-moment.js";

// Players are drawn from a small skeleton in body space (forward, right, up,
// in yards) projected through an affine basis taken at the player's feet.
// That keeps foreshortening right from any facing without per-limb
// projections, and costs about the same as the old flat figure.

const SKIN = ["#8d5a3b", "#6b432c", "#a8754f", "#c69472", "#5a3826", "#e0b48f"];
const anim = new WeakMap();

function hashId(id) {
  let h = 0;
  const s = String(id);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function shadeHex(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.round(Math.max(0, Math.min(255, k > 0 ? v + (255 - v) * k : v * (1 + k))));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

// A closed curve through the midpoints of a polygon's edges, its corners as
// control points: smooth, with no boxy corners.
function smoothPath(ctx, pts) {
  const n = pts.length;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const m0 = mid(pts[n - 1], pts[0]);
  ctx.moveTo(m0.x, m0.y);
  for (let i = 0; i < n; i++) {
    const m = mid(pts[i], pts[(i + 1) % n]);
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y);
  }
  ctx.closePath();
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

// Convex hull of 2D points (monotone chain); small inputs only.
function hull(pts) {
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function limb(ctx, a, b, color, w) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

// Step the gait by distance actually covered, so a paused replay freezes
// mid-stride and a player who stops plants his feet.
function gait(p, now) {
  let a = anim.get(p);
  if (!a) {
    a = { ph: hashId(p.id) % 7, x: p.x, y: p.y, t: now };
    anim.set(p, a);
  }
  const d = Math.hypot(p.x - a.x, p.y - a.y);
  const sp = Math.hypot(p.vx, p.vy);
  if (d < 1.2) a.ph += (d * Math.PI * 2) / (1.3 + sp * 0.1);
  a.x = p.x;
  a.y = p.y;
  a.t = now;
  return a.ph;
}

// The pose: joints in body space [forward, right, up].
export function pose(p, ctxInfo, ph) {
  const { state, huddle, deadFor, fallers, replay, moment } = ctxInfo;
  const phase = moment ? moment.phase : state.phase;
  let sp = Math.hypot(p.vx, p.vy);
  const presnap = phase === "presnap";
  if (phase === "dead" && !replay) sp *= Math.max(0, 1 - deadFor * 2.5);
  const F = [Math.cos(p.facing), Math.sin(p.facing)];
  const R = [Math.sin(p.facing), -Math.cos(p.facing)];
  // Swing direction in body space follows velocity (backpedals swing back).
  let sF = 1;
  let sR = 0;
  if (sp > 0.3) {
    const v = Math.hypot(p.vx, p.vy);
    sF = (p.vx * F[0] + p.vy * F[1]) / v;
    sR = (p.vx * R[0] + p.vy * R[1]) / v;
  }
  const amp = Math.min(0.44, sp * 0.058);
  const o = {
    F,
    R,
    hipZ: 0.98 - amp * 0.18,
    lean: Math.min(0.24, sp * 0.026) * sF,
    shZ: 1.6 - amp * 0.16,
    headF: 0,
    stagger: 0,
    width: 0.13,
    hands: null,
    fall: 0,
    ph,
    amp,
    sF,
    sR,
  };
  const ball = state.ball;
  const carrier = moment ? moment.carrier : state.carrier;
  const carrying = carrier === p.id || (p.side === "O" && p.pos === "QB" && !carrier && (moment ? moment.held : ball.state === "held"));
  const isQb = p === state.qb;
  if (p.down > 0) o.fall = 1.45;
  else if (fallers && fallers.has(p.id) && !replay && !(moment && state.tackle)) o.fall = Math.min(1.45, Math.max(0, deadFor - 0.05) * 4.2);

  if (presnap && huddle && sp < 0.6) {
    if (!isQb) {
      o.hipZ = 0.86;
      o.shZ = 1.32;
      o.lean = 0.3;
      o.hands = [[0.24, -0.15, 0.62], [0.24, 0.15, 0.62]];
    }
  } else if ((presnap && sp < 0.6) || (moment && waitsInStance(p, state, moment))) {
    const uc = isQb && p.y > state.los - 2.2;
    if (p.pos === "OL" || p.pos === "DL" || (p.pos === "EDGE" && p.y - state.los < 1.4)) {
      // Three-point stance.
      o.hipZ = 0.66;
      o.shZ = 0.92;
      o.lean = 0.42;
      o.headF = 0.1;
      o.width = 0.22;
      o.stagger = 0.18;
      o.hands = [[0.2, -0.2, 0.55], [0.62, 0.16, 0.03]];
    } else if (isQb) {
      if (uc) {
        o.hipZ = 0.8;
        o.shZ = 1.38;
        o.lean = 0.26;
        o.width = 0.17;
        o.hands = [[0.55, -0.03, 0.78], [0.55, 0.03, 0.8]];
      } else {
        o.hipZ = 0.9;
        o.shZ = 1.5;
        o.lean = 0.1;
        o.width = 0.15;
        o.hands = [[0.3, -0.12, 1.0], [0.3, 0.12, 1.0]];
      }
    } else if (p.pos === "RB" || p.pos === "FB") {
      o.hipZ = 0.82;
      o.shZ = 1.38;
      o.lean = 0.26;
      o.width = 0.16;
      o.hands = [[0.22, -0.15, 0.64], [0.22, 0.15, 0.64]];
    } else {
      // Two-point stance: skill players, linebackers and defensive backs.
      o.hipZ = 0.84;
      o.shZ = 1.42;
      o.lean = 0.2;
      o.stagger = p.side === "O" ? 0.32 : 0.2;
      o.width = 0.15;
      o.hands = p.pos === "LB" ? [[0.3, -0.16, 1.15], [0.3, 0.16, 1.15]] : [[0.12, -0.24, 0.82], [0.12, 0.24, 0.82]];
    }
  } else if (phase !== "presnap") {
    const ti = state.throwInfo;
    const since = ti && isQb ? (moment ? moment.t : state.t) - ti.t : 99;
    if (isQb && since >= 0 && since < 0.45 && !ti.throwaway) {
      // Release and follow-through with the right arm.
      const k = Math.min(1, since / 0.12);
      const f = Math.max(0, (since - 0.12) / 0.33);
      const hand = since < 0.12 ? [-0.18 + k * 0.62, 0.26 - k * 0.1, 1.98 - k * 0.2] : [0.44 - f * 0.1, 0.16 - f * 0.34, 1.78 - f * 0.8];
      o.hands = [[0.22, -0.2, 1.2 - f * 0.2], hand];
      o.lean = 0.12 + k * 0.12;
    } else if (carrying) {
      if (isQb && !carrier && !state.qbRunner && sp < 4) {
        o.hands = [[0.22, -0.06, 1.34], [0.22, 0.06, 1.36]];
      } else {
        o.hands = [null, [0.16, 0.2, 1.16]];
      }
    } else if ((moment ? moment.air : ball.state === "air") && ti && ti.targetId === p.id) {
      const d = Math.hypot(ball.x - p.x, ball.y - p.y);
      if (d < 4.5) {
        const up = moment && ball.catchZ ? Math.max(1.1, Math.min(2.1, ball.catchZ + 0.2)) : 1.75 + Math.min(0.5, (ball.z || 1.5) - 1.5) * 0.5;
        o.hands = [[0.32, -0.1, up], [0.32, 0.1, up]];
      }
    } else if (p.status === "blocking" || (p.pos === "OL" && phase === "live")) {
      o.hipZ = 0.84;
      o.shZ = 1.42;
      o.lean = 0.24;
      o.width = 0.2;
      o.hands = [[0.55, -0.14, 1.22], [0.55, 0.14, 1.22]];
    } else if ((p.pos === "DL" || p.pos === "EDGE") && phase === "live" && p.rush) {
      o.hipZ = 0.82;
      o.shZ = 1.38;
      o.lean = Math.max(o.lean, 0.3);
      o.hands = [[0.52, -0.16, 1.22], [0.5, 0.16, 1.28]];
    }
  }
  return moment ? bendPose(o, p, state, moment) : o;
}

// Body space to screen, with the fall rotating the body forward about the feet.
function makeS(ox, oy, o, ex, ey, ez, camF) {
  const F = o.F;
  const R = o.R;
  const cf = Math.cos(o.fall);
  const sf = Math.sin(o.fall);
  return (f, r, z) => {
    let ff = f;
    let zz = z;
    if (o.fall) {
      ff = f * cf + z * sf;
      zz = Math.max(0.05, -f * sf + z * cf);
    }
    const wx = ff * F[0] + r * R[0];
    const wy = ff * F[1] + r * R[1];
    return { x: ox + wx * ex[0] + wy * ey[0] + zz * ez[0], y: oy + wx * ex[1] + wy * ey[1] + zz * ez[1], d: wy * camF[1] + zz * camF[2] };
  };
}

// Draws one figure. `uni` is a uniform from teams.js. Returns the head and
// foot screen points for labels, or null when off camera.
export function drawFigure(ctx, cam, p, uni, ctxInfo, now, opts = {}) {
  const fs = opts.figScale || 1;
  const P = opts.project || ((x, y, z) => project(cam, x, y, z));
  const foot = P(p.x, p.y, 0);
  if (!foot) return null;
  const s = foot.scale * fs;
  if (foot.x < -s * 3 || foot.x > cam.W + s * 3 || foot.y < -s * 3 || foot.y > cam.H + s * 4) return null;
  const px = P(p.x + 1, p.y, 0);
  const py = P(p.x, p.y + 1, 0);
  const pz = P(p.x, p.y, 1);
  if (!px || !py || !pz) return null;
  const ex = [(px.x - foot.x) * fs, (px.y - foot.y) * fs];
  const ey = [(py.x - foot.x) * fs, (py.y - foot.y) * fs];
  const ez = [(pz.x - foot.x) * fs, (pz.y - foot.y) * fs];
  const camF = cam.basis.f;
  const o = pose(p, ctxInfo, gait(p, now));

  if (opts.highlight) {
    ctx.strokeStyle = opts.highlight;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(foot.x, foot.y, s * 0.75, s * 0.3, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Far away: a cheap silhouette.
  if (s < 6.5) {
    const S = makeS(foot.x, foot.y, o, ex, ey, ez, camF);
    const hip = S(o.lean * 0.3, 0, o.hipZ);
    const sh = S(o.lean, 0, o.shZ);
    const hd = S(o.lean * 1.1 + o.headF, 0, o.shZ + 0.28);
    ctx.lineCap = "round";
    limb(ctx, { x: foot.x, y: foot.y }, hip, uni.pants, Math.max(1.6, s * 0.3));
    limb(ctx, hip, sh, uni.jersey, Math.max(2, s * 0.5));
    ctx.fillStyle = uni.helmet;
    ctx.beginPath();
    ctx.arc(hd.x, hd.y, Math.max(1.2, s * 0.15), 0, Math.PI * 2);
    ctx.fill();
    return { head: { x: hd.x, y: hd.y - s * 0.2 }, foot, s };
  }

  const head = paintBody(ctx, makeS(foot.x, foot.y, o, ex, ey, ez, camF), s, o, uni, p);
  return { head, foot, s };
}

// Paints the body with `S` mapping body space to the target's pixels.
// Returns the top of the helmet, for labels.
function paintBody(ctx, S, s, o, uni, p) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const amp = o.amp;
  const legs = [];
  for (const side of [-1, 1]) {
    const phs = o.ph + (side > 0 ? Math.PI : 0);
    const swing = Math.sin(phs) * amp;
    const lift = Math.max(0, Math.cos(phs)) * amp * 0.55;
    const stag = o.stagger * (side > 0 ? -1 : 0.6);
    const hip = S(o.lean * 0.15, side * 0.12, o.hipZ);
    const af = o.sF * swing + stag;
    const ar = side * o.width + o.sR * swing;
    const ankle = S(af, ar, 0.07 + lift);
    const knee = S(af * 0.5 + 0.1 + lift * 0.5 + (0.98 - o.hipZ) * 0.6, ar * 0.8 + side * 0.02, 0.07 + (o.hipZ - 0.07) * 0.5 + lift * 0.6);
    const toe = S(af + 0.13, ar, 0.04 + lift * 0.8);
    legs.push({ side, hip, knee, ankle, toe, d: knee.d });
  }
  const arms = [];
  for (const side of [-1, 1]) {
    const shp = S(o.lean, side * 0.27, o.shZ);
    const set = o.hands && o.hands[side > 0 ? 1 : 0];
    let hand;
    let elbow;
    if (set) {
      hand = S(set[0], set[1], set[2]);
      elbow = S((o.lean + set[0]) * 0.5 - 0.04, side * 0.3 + set[1] * 0.3, (o.shZ + set[2]) * 0.5 - 0.06);
    } else {
      const sw = -Math.sin(o.ph + (side > 0 ? Math.PI : 0)) * (0.08 + amp * 0.7);
      elbow = S(o.lean - 0.04 + sw * 0.5, side * 0.32, o.shZ - 0.28);
      hand = S(o.lean + 0.08 + sw, side * 0.3, o.shZ - 0.52 + Math.abs(sw) * 0.3);
    }
    arms.push({ side, sh: shp, elbow, hand, d: hand.d });
  }

  const W = (k) => Math.max(1, s * k);
  const lean = o.lean;
  const tz = o.shZ;
  const hz = o.hipZ;
  // Torso: shoulder pads rounding over the top, tapering to the waist.
  const pts = [];
  for (const df of [-0.13, 0.12]) {
    pts.push(S(lean + df * 0.8, -0.2, tz + 0.05), S(lean + df * 0.8, 0.2, tz + 0.05));
    pts.push(S(lean + df, -0.3, tz - 0.04), S(lean + df, 0.3, tz - 0.04));
    pts.push(S(lean * 0.75 + df * 0.85, -0.25, tz - 0.22), S(lean * 0.75 + df * 0.85, 0.25, tz - 0.22));
    pts.push(S(lean * 0.3 + df * 0.85, -0.16, hz + 0.14), S(lean * 0.3 + df * 0.85, 0.16, hz + 0.14));
  }
  const torso = hull(pts);
  const outline = luminance(uni.jersey) < 0.45 ? "rgba(255,255,255,0.7)" : "rgba(0,0,0,0.45)";
  const edge = Math.max(1, s * 0.03);
  const stroke = (segs, color, w) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    for (const [a, b] of segs) {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  };
  // An arm: upper arm and forearm with a bend at the elbow, a glove.
  const armSegs = (list) => list.flatMap((A) => [[A.sh, A.elbow], [A.elbow, A.hand]]);
  const drawArms = (list, outlined) => {
    if (!list.length) return;
    if (outlined) stroke(armSegs(list), outline, W(0.125) + edge * 2);
    stroke(list.map((A) => [A.sh, A.elbow]), uni.jersey, W(0.125));
    stroke(list.map((A) => [A.elbow, A.hand]), uni.sleeve === uni.jersey ? shadeHex(uni.jersey, -0.18) : uni.sleeve, W(0.095));
    ctx.fillStyle = uni.jersey === "#F3F2EE" ? "#e6e4de" : uni.trim;
    ctx.beginPath();
    const r = W(0.055);
    for (const A of list) {
      ctx.moveTo(A.hand.x + r, A.hand.y);
      ctx.arc(A.hand.x, A.hand.y, r, 0, Math.PI * 2);
    }
    ctx.fill();
  };

  // Legs: thighs and lower legs that bend at the knee, shoes, a rounded seat.
  stroke(legs.map((L) => [L.knee, L.ankle]), uni.socks, W(0.1));
  ctx.fillStyle = "#16171a";
  ctx.beginPath();
  for (const L of legs) {
    const ang = Math.atan2(L.toe.y - L.ankle.y, L.toe.x - L.ankle.x);
    const mx = (L.ankle.x + L.toe.x) / 2;
    const my = (L.ankle.y + L.toe.y) / 2;
    const rx = Math.max(W(0.06), Math.hypot(L.toe.x - L.ankle.x, L.toe.y - L.ankle.y) * 0.75);
    ctx.moveTo(mx + Math.cos(ang) * rx, my + Math.sin(ang) * rx);
    ctx.ellipse(mx, my, rx, W(0.05), ang, 0, Math.PI * 2);
  }
  ctx.fill();
  stroke(legs.map((L) => [L.hip, L.knee]), uni.pants, W(0.16));
  const hipL = S(lean * 0.2, -0.09, hz);
  const hipR = S(lean * 0.2, 0.09, hz);
  stroke([[hipL, hipR]], uni.pants, W(0.24));

  const torsoD = S(lean * 0.6, 0, (tz + hz) / 2).d;
  const behind = arms.filter((A) => A.d > torsoD + 0.02);
  const front = arms.filter((A) => A.d <= torsoD + 0.02);
  drawArms(behind, false);
  // The torso as a smooth curve through its outline, edged so dark and
  // green jerseys stand off the turf.
  ctx.beginPath();
  smoothPath(ctx, torso);
  ctx.fillStyle = uni.jersey;
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = edge;
  ctx.stroke();
  drawArms(front, true);

  // Helmet: shell with an outline and stripe, a dark facemask when the
  // face is toward the camera.
  const hcF = lean * 1.08 + o.headF;
  const hcZ = tz + 0.27;
  const hc = S(hcF, 0, hcZ);
  const hr = W(0.17);
  if (uni.coach) {
    // Sideline coaches wear caps.
    ctx.fillStyle = SKIN[hashId(p.id) % SKIN.length];
    ctx.beginPath();
    ctx.arc(hc.x, hc.y, hr * 0.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = uni.helmet;
    ctx.beginPath();
    ctx.arc(hc.x, hc.y - hr * 0.15, hr * 0.85, Math.PI, 0);
    ctx.fill();
    return { x: hc.x, y: hc.y - hr * 1.3 };
  }
  ctx.fillStyle = uni.helmet;
  ctx.beginPath();
  ctx.ellipse(hc.x, hc.y, hr * 0.96, hr * 1.06, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.lineWidth = Math.max(1, s * 0.022);
  ctx.stroke();
  const face = S(hcF + 0.13, 0, hcZ - 0.04);
  if (face.d < hc.d - 0.02) {
    ctx.fillStyle = uni.mask;
    ctx.beginPath();
    ctx.ellipse(face.x, face.y + hr * 0.15, hr * 0.55, hr * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (s > 7) {
    ctx.strokeStyle = uni.stripe;
    ctx.lineWidth = Math.max(1.5, s * 0.07);
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = 0.35 + (i / 6) * (Math.PI - 0.5);
      const q = S(hcF + Math.cos(a) * 0.15, 0, hcZ + Math.sin(a) * 0.15);
      if (i) ctx.lineTo(q.x, q.y);
      else ctx.moveTo(q.x, q.y);
    }
    ctx.stroke();
  }
  // A glossy highlight: what makes a shell read as a helmet, not a head.
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.beginPath();
  ctx.ellipse(hc.x - hr * 0.38, hc.y - hr * 0.42, hr * 0.3, hr * 0.2, -0.6, 0, Math.PI * 2);
  ctx.fill();
  return { x: hc.x, y: hc.y - hr * 1.3 };
}

// Every player's shadow, one fill per light, under all the figures: one
// from the sun, or two softer ones under stadium lights.
export function drawShadows(ctx, cam, players, lights, figScale = 1) {
  for (const L of lights) {
    ctx.fillStyle = L.color;
    ctx.beginPath();
    for (const p of players) {
      const foot = project(cam, p.x, p.y, 0);
      if (!foot || foot.x < -50 || foot.x > cam.W + 50 || foot.y < -20 || foot.y > cam.H + 50) continue;
      const len = p.down > 0 ? 0.35 : 0.55;
      const c = project(cam, p.x + L.x * len, p.y + L.y * len, 0);
      if (!c) continue;
      const s = foot.scale * figScale;
      const ang = Math.atan2(c.y - foot.y, c.x - foot.x);
      const rx = s * (0.3 + len * 0.45);
      ctx.moveTo(c.x + Math.cos(ang) * rx, c.y + Math.sin(ang) * rx);
      ctx.ellipse(c.x, c.y, rx, s * 0.17, ang, 0, Math.PI * 2);
    }
    ctx.fill();
  }
}

// Where a ball carrier holds the ball, in world space.
export function holdPoint(p, state, moment = null) {
  const F = [Math.cos(p.facing), Math.sin(p.facing)];
  const R = [Math.sin(p.facing), -Math.cos(p.facing)];
  const qbHolding = p === state.qb && !(moment ? moment.carrier : state.carrier) && !state.qbRunner && Math.hypot(p.vx, p.vy) < 4;
  const at = qbHolding ? { x: p.x + F[0] * 0.27, y: p.y + F[1] * 0.27, z: 1.36 } : { x: p.x + F[0] * 0.16 + R[0] * 0.19, y: p.y + F[1] * 0.16 + R[1] * 0.19, z: 1.2 };
  return moment ? ballAt(at, p, state, moment) : at;
}

// A figure drawn flat for sideline sprites: an orthographic side-on view
// with its feet at (x, y), `s` pixels per yard, facing right.
export function drawSpriteFigure(g, x, y, s, uni, seed, pose = "stand") {
  const p = { x: 0, y: 0, vx: 0, vy: 0, facing: -0.35, id: `s${seed}`, num: 0, down: 0, pos: "WR", side: "O", status: "set" };
  const cam = { W: 1e4, H: 1e4, basis: { f: [0, 1, -0.3] } };
  const proj = (wx, wy, wz) => ({ x: x + wx * s + wy * s * 0.35, y: y - wz * s - wy * s * 0.12, scale: s });
  const state = { phase: pose === "lean" ? "presnap" : "sideline", ball: { state: "dead" }, qb: null, carrier: null, los: -99, t: 0 };
  const info = { state, huddle: true, deadFor: 9, fallers: null, replay: false };
  return drawFigure(g, cam, p, uni, info, 0, { project: proj });
}
