import { project } from "./camera.js";

// Players are drawn from a small skeleton in body space (forward, right, up,
// in yards) projected through an affine basis taken at the player's feet.
// That keeps foreshortening right from any facing without per-limb
// projections, and costs about the same as the old flat figure.

const SKIN = ["#8d5a3b", "#6b432c", "#a8754f", "#c69472", "#5a3826", "#e0b48f"];
const anim = new WeakMap();
const numberSprites = new Map();

function hashId(id) {
  let h = 0;
  const s = String(id);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

// A jersey number baked once per color set, then mapped onto the torso.
// New ones are limited per frame so a fresh roster doesn't stall a frame.
let frameNow = 0;
let spriteBudget = { t: -1, n: 0 };
function numberSprite(num, uni) {
  const key = `${num}|${uni.number}|${uni.outline}`;
  let c = numberSprites.get(key);
  if (c) return c;
  if (spriteBudget.t !== frameNow) spriteBudget = { t: frameNow, n: 0 };
  if (spriteBudget.n++ >= 3) return null;
  c = document.createElement("canvas");
  c.width = 72;
  c.height = 60;
  const g = c.getContext("2d");
  g.font = "800 52px 'Arial Narrow', 'Roboto Condensed', 'Helvetica Neue', Arial, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  const text = String(num);
  const w = g.measureText(text).width;
  const sx = Math.min(1, 64 / w);
  g.setTransform(sx, 0, 0, 1, 36, 32);
  g.lineWidth = 7;
  g.strokeStyle = uni.outline;
  g.strokeText(text, 0, 0);
  g.fillStyle = uni.number;
  g.fillText(text, 0, 0);
  numberSprites.set(key, c);
  return c;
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

// Polygons go in counterclockwise so overlapping pieces of one fill union
// under the nonzero rule.
function addPoly(ctx, pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  const n = pts.length;
  const at = a < 0 ? (i) => pts[i] : (i) => pts[n - 1 - i];
  ctx.moveTo(at(0).x, at(0).y);
  for (let i = 1; i < n; i++) ctx.lineTo(at(i).x, at(i).y);
  ctx.closePath();
}

// A limb as a quad of width `w` from a to b, ends extended a little.
function addLimb(ctx, a, b, w) {
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  dx /= l;
  dy /= l;
  const e = w * 0.3;
  const nx = -dy * w * 0.5;
  const ny = dx * w * 0.5;
  const ax = a.x - dx * e;
  const ay = a.y - dy * e;
  const bx = b.x + dx * e;
  const by = b.y + dy * e;
  addPoly(ctx, [{ x: ax + nx, y: ay + ny }, { x: bx + nx, y: by + ny }, { x: bx - nx, y: by - ny }, { x: ax - nx, y: ay - ny }]);
}

function fillPoly(ctx, pts, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fill();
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
function pose(p, ctxInfo, ph) {
  const { state, huddle, deadFor, fallers, replay } = ctxInfo;
  const phase = state.phase;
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
  const carrying = state.carrier === p.id || (p.side === "O" && p.pos === "QB" && !state.carrier && ball.state === "held");
  const isQb = p === state.qb;
  if (p.down > 0) o.fall = 1.45;
  else if (fallers && fallers.has(p.id) && !replay) o.fall = Math.min(1.45, Math.max(0, deadFor - 0.05) * 4.2);

  if (presnap && huddle && sp < 0.6) {
    if (!isQb) {
      o.hipZ = 0.86;
      o.shZ = 1.32;
      o.lean = 0.3;
      o.hands = [[0.24, -0.15, 0.62], [0.24, 0.15, 0.62]];
    }
  } else if (presnap && sp < 0.6) {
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
    const since = ti && isQb ? state.t - ti.t : 99;
    if (isQb && since >= 0 && since < 0.45 && !ti.throwaway) {
      // Release and follow-through with the right arm.
      const k = Math.min(1, since / 0.12);
      const f = Math.max(0, (since - 0.12) / 0.33);
      const hand = since < 0.12 ? [-0.18 + k * 0.62, 0.26 - k * 0.1, 1.98 - k * 0.2] : [0.44 - f * 0.1, 0.16 - f * 0.34, 1.78 - f * 0.8];
      o.hands = [[0.22, -0.2, 1.2 - f * 0.2], hand];
      o.lean = 0.12 + k * 0.12;
    } else if (carrying) {
      if (isQb && !state.carrier && !state.qbRunner && sp < 4) {
        o.hands = [[0.22, -0.06, 1.34], [0.22, 0.06, 1.36]];
      } else {
        o.hands = [null, [0.16, 0.2, 1.16]];
      }
    } else if (ball.state === "air" && ti && ti.targetId === p.id) {
      const d = Math.hypot(ball.x - p.x, ball.y - p.y);
      if (d < 4.5) {
        const up = 1.75 + Math.min(0.5, (ball.z || 1.5) - 1.5) * 0.5;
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
  return o;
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
  frameNow = now;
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

  const head = paintBody(ctx, makeS(foot.x, foot.y, o, ex, ey, ez, camF), s, o, uni, p, camF);
  return { head, foot, s };
}

// Paints the body with `S` mapping body space to the target's pixels.
// Returns the top of the helmet, for labels.
function paintBody(ctx, S, s, o, uni, p, camF) {
  const F = o.F;
  const skin = SKIN[hashId(p.id) % SKIN.length];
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
  // Small figures skip the fine detail (shading, stripe, highlight, face).
  const fine = s > 13;
  // Same-color pieces share one fill: limbs are quads added to a path.
  const limbs = (list, ka, kb, w) => {
    for (const L of list) addLimb(ctx, L[ka], L[kb], w);
  };
  const forearms = (list) => {
    if (!list.length) return;
    ctx.beginPath();
    limbs(list, "elbow", "hand", W(0.085));
    ctx.fillStyle = skin;
    ctx.fill();
    ctx.fillStyle = uni.jersey === "#F3F2EE" ? "#e6e4de" : uni.trim;
    ctx.beginPath();
    const r = W(0.055);
    for (const A of list) {
      ctx.moveTo(A.hand.x + r, A.hand.y);
      ctx.arc(A.hand.x, A.hand.y, r, 0, Math.PI * 2);
    }
    ctx.fill();
  };

  legs.sort((a, b) => b.d - a.d);

  const lean = o.lean;
  const tz = o.shZ;
  const hz = o.hipZ;
  const pts = [];
  for (const df of [-0.13, 0.12]) {
    pts.push(S(lean + df, -0.3, tz - 0.02), S(lean + df, 0.3, tz - 0.02), S(lean + df * 0.8, -0.29, tz - 0.14), S(lean + df * 0.8, 0.29, tz - 0.14));
    pts.push(S(lean * 0.3 + df * 0.9, -0.17, hz + 0.16), S(lean * 0.3 + df * 0.9, 0.17, hz + 0.16));
  }
  const torsoD = S(lean * 0.6, 0, (tz + hz) / 2).d;
  const hips = [];
  for (const df of [-0.12, 0.1]) hips.push(S(lean * 0.2 + df, -0.17, hz + 0.18), S(lean * 0.2 + df, 0.17, hz + 0.18), S(df, -0.15, hz - 0.12), S(df, 0.15, hz - 0.12));

  const behind = arms.filter((a) => a.d > torsoD + 0.02);
  const front = arms.filter((a) => a.d <= torsoD + 0.02);

  // Legs: hips and thighs in the pants color, shins in socks, cleats.
  ctx.beginPath();
  addPoly(ctx, hull(hips));
  limbs(legs, "hip", "knee", W(0.17));
  ctx.fillStyle = uni.pants;
  ctx.fill();
  ctx.beginPath();
  limbs(legs, "knee", "ankle", W(0.11));
  ctx.fillStyle = uni.socks;
  ctx.fill();
  ctx.strokeStyle = "#141414";
  ctx.lineWidth = W(0.09);
  ctx.beginPath();
  for (const L of legs) {
    ctx.moveTo(L.ankle.x, L.ankle.y);
    ctx.lineTo(L.toe.x, L.toe.y);
  }
  ctx.stroke();
  // Forearms behind the body, then jersey (torso and sleeves), then the
  // forearms in front.
  forearms(behind);
  const torso = hull(pts);
  ctx.beginPath();
  addPoly(ctx, torso);
  limbs(arms, "sh", "elbow", W(0.13));
  ctx.fillStyle = uni.jersey;
  ctx.fill();
  if (uni.stripes) {
    // Officials' vertical stripes.
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(torso[0].x, torso[0].y);
    for (let i = 1; i < torso.length; i++) ctx.lineTo(torso[i].x, torso[i].y);
    ctx.closePath();
    ctx.clip();
    ctx.strokeStyle = "#111";
    ctx.lineWidth = W(0.06);
    ctx.beginPath();
    for (let r = -0.3; r <= 0.31; r += 0.12) {
      for (const df of [-0.14, 0.13]) {
        const a = S(lean + df, r, tz + 0.05);
        const b = S(lean * 0.3 + df, r * 0.6, hz + 0.1);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }
  if (fine) {
    // Shading on the side away from the light.
    ctx.globalAlpha *= 0.18;
    fillPoly(ctx, [S(lean - 0.13, 0.3, tz - 0.02), S(lean * 0.3, 0.17, hz + 0.16), S(lean * 0.3 + 0.1, 0.17, hz + 0.16), S(lean + 0.12, 0.3, tz - 0.02)], "#000");
    ctx.globalAlpha /= 0.18;
  }

  // Number on the back (or chest) when that side faces the camera.
  if (p.num && s > 9) {
    const shM = S(lean, 0, tz);
    const hpM = S(lean * 0.3, 0, hz + 0.1);
    const up = [shM.x - hpM.x, shM.y - hpM.y];
    // Back normal in world: away from the facing, tipped up by the lean.
    const pitch = Math.atan2(lean - lean * 0.3, tz - hz - 0.1);
    const nF = -Math.cos(pitch);
    const nZ = Math.sin(pitch);
    const nWy = nF * F[1];
    const facing = nWy * camF[1] + nZ * camF[2];
    if (Math.abs(facing) > 0.32) {
      const back = facing < 0;
      const off = back ? -0.135 : 0.13;
      const c = S(lean * 0.62 + off, 0, hz + (tz - hz) * 0.56);
      const r0 = S(lean * 0.62 + off, back ? 0.5 : -0.5, hz + (tz - hz) * 0.56);
      const sprite = numberSprite(p.num, uni);
      if (sprite) {
        const xa = [(r0.x - c.x) * 0.56, (r0.y - c.y) * 0.56];
        const ya = [-up[0] * 0.62, -up[1] * 0.62];
        ctx.save();
        ctx.transform(xa[0] / 36, xa[1] / 36, ya[0] / 30, ya[1] / 30, c.x, c.y);
        ctx.drawImage(sprite, -36, -30);
        ctx.restore();
      }
    }
  }

  forearms(front);

  // Helmet: shell, highlight, center stripe and facemask.
  const hcF = lean * 1.08 + o.headF;
  const hcZ = tz + 0.27;
  const hc = S(hcF, 0, hcZ);
  const hr = W(0.145);
  const face = S(hcF + 0.12, 0, hcZ - 0.03);
  const faceShows = face.d < hc.d - 0.02;
  const mask = () => {
    const a = S(hcF + 0.15, -0.09, hcZ - 0.02);
    const b = S(hcF + 0.15, 0.09, hcZ - 0.02);
    const c = S(hcF + 0.14, -0.08, hcZ - 0.08);
    const d = S(hcF + 0.14, 0.08, hcZ - 0.08);
    ctx.strokeStyle = uni.mask;
    ctx.lineWidth = W(0.03);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(d.x, d.y);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(c.x, c.y);
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(d.x, d.y);
    ctx.stroke();
  };
  if (uni.coach) {
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(hc.x, hc.y, hr * 0.85, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = uni.helmet;
    ctx.beginPath();
    ctx.arc(hc.x, hc.y - hr * 0.15, hr * 0.9, Math.PI, 0);
    ctx.fill();
    const bill = S(hcF + 0.17, 0, hcZ + 0.01);
    limb(ctx, { x: hc.x, y: hc.y - hr * 0.15 }, bill, uni.helmet, W(0.05));
    ctx.strokeStyle = "#1a1a1a";
    ctx.lineWidth = W(0.025);
    ctx.beginPath();
    ctx.arc(hc.x, hc.y, hr * 1.02, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    return { x: hc.x, y: hc.y - hr * 1.3 };
  }
  if (!faceShows && fine) mask();
  ctx.fillStyle = uni.helmet;
  ctx.beginPath();
  ctx.arc(hc.x, hc.y, hr, 0, Math.PI * 2);
  ctx.fill();
  if (faceShows) {
    ctx.fillStyle = fine ? "#2a1d16" : skin;
    ctx.beginPath();
    ctx.ellipse(face.x, face.y + hr * 0.12, hr * 0.5, hr * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    if (fine) {
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.ellipse(face.x, face.y + hr * 0.18, hr * 0.36, hr * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (!fine) {
    if (faceShows) mask();
    return { x: hc.x, y: hc.y - hr * 1.3 };
  }
  ctx.strokeStyle = uni.stripe;
  ctx.lineWidth = W(0.032);
  ctx.beginPath();
  for (let i = 0; i <= 6; i++) {
    const a = 0.35 + (i / 6) * (Math.PI - 0.5);
    const q = S(hcF + Math.cos(a) * 0.14, 0, hcZ + Math.sin(a) * 0.14);
    if (i) ctx.lineTo(q.x, q.y);
    else ctx.moveTo(q.x, q.y);
  }
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.32)";
  ctx.beginPath();
  ctx.arc(hc.x - hr * 0.3, hc.y - hr * 0.35, hr * 0.32, 0, Math.PI * 2);
  ctx.fill();
  if (faceShows) mask();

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
export function holdPoint(p, state) {
  const F = [Math.cos(p.facing), Math.sin(p.facing)];
  const R = [Math.sin(p.facing), -Math.cos(p.facing)];
  const qbHolding = p === state.qb && !state.carrier && !state.qbRunner && Math.hypot(p.vx, p.vy) < 4;
  if (qbHolding) return { x: p.x + F[0] * 0.27, y: p.y + F[1] * 0.27, z: 1.36 };
  return { x: p.x + F[0] * 0.16 + R[0] * 0.19, y: p.y + F[1] * 0.16 + R[1] * 0.19, z: 1.2 };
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
