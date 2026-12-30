// Sky hidden by bodies and cleats, stamped each frame into one small map
// around the view. wear.js keeps the trail feet leave behind.
// r of the contact map: soft shade under the whole body. g: the tight dark
// where a sole, knee or fallen body meets the grass.
import { THREE } from "../render/shared.js";
import { gray, blot } from "./blot.js";
import { createTrample } from "./wear.js";

const N = 512, SIZE = 40, PER = N / SIZE; // 7 cm texels

export function createContact(centerX) {
  const dyn = gray(N, N, 2), trample = createTrample(centerX);
  const box = new THREE.Vector4(0, 0, 0, 0);
  let list = [], scale = 1, dirty = true, empty = true;
  let spread = 1, weight = 0.6;
  let bones = null, scanIn = 0;
  const bodies = [], shoes = [], limbs = [], shod = [];

  // The animated rig's feet stand where the cleats are drawn; the
  // simulation's joints can be a hand's width off.
  function findFeet(top) {
    if (bones && --scanIn > 0) return bones;
    scanIn = 120;
    bones = [];
    const open = {};
    top.traverse((o) => {
      if (!o.isBone) return;
      const m = /^(foot|ball)_([lr])$/i.exec(o.name);
      if (!m) return;
      let rig = o; while (rig.parent && rig.parent.isBone) rig = rig.parent;
      const key = `${rig.id}:${m[2]}`;
      (open[key] ||= {})[m[1].toLowerCase()] = o;
    });
    for (const k in open) if (open[k].foot) bones.push(open[k]);
    return bones;
  }
  const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };

  function gather(obj) {
    bodies.length = 0; shoes.length = 0; limbs.length = 0;
    // A limb near the grass: from a to b, r thick.
    const limb = (a, b, r, k) => { if (a && b && Math.min(a[2], b[2]) < 0.75 * k) limbs.push(a[0], a[1], a[2], b[0], b[1], b[2], r * k); };
    const shoe = (x, y, tx, ty, lift) => { if (lift < 0.5) shoes.push(x, y, tx, ty, Math.max(0, lift)); };
    let any = false;
    for (const it of list) {
      if (!it || it.hideBody) continue;
      const J = it.J;
      const x = J ? J.pelvis[0] : it.x, y = J ? J.pelvis[1] : it.y, z = J ? J.pelvis[2] : 1;
      const k = (J && J.k) || scale;
      bodies.push(x, y, z / k, k);
      if (J) {
        limb(J.pelvis, J.chest, 0.22, k); limb(J.chest, J.head, 0.16, k);
        if (J.legs) for (const l of J.legs) if (l.knee && l.knee[2] < 0.4 * k) { limb(l.hip, l.knee, 0.1, k); limb(l.knee, l.ankle, 0.07, k); }
        if (J.arms) for (const a of J.arms) limb(a.elbow || a.sh, a.hand, 0.06, k);
      }
      if (it.feet) for (const f of it.feet) shoe(f[0], f[1], f[0], f[1] + 0.12, f[2] - 0.1);
      else if (J && J.legs) any = true;
    }
    if (!any) return;
    const rigs = findFeet(obj);
    shod.length = 0;
    for (const { foot, ball } of rigs) {
      const a = foot.matrixWorld.elements, b = (ball || foot).matrixWorld.elements;
      // Only cleats under one of the listed players.
      let k = 0;
      for (let i = 0; i < bodies.length && !k; i += 4) if (Math.abs(bodies[i] - a[12]) < 1.6 * bodies[i + 3] && Math.abs(bodies[i + 1] - a[13]) < 1.6 * bodies[i + 3]) k = bodies[i + 3];
      if (!k || !shown(foot)) continue;
      shod.push(a[12], a[13]);
      shoe(a[12], a[13], b[12], b[13], Math.min(a[14] / k - 0.12, b[14] / k - 0.05));
    }
    // Players drawn without such a rig keep the simulation's feet.
    for (const it of list) {
      if (!it || it.hideBody || it.feet || !it.J || !it.J.legs) continue;
      const J = it.J, k = J.k || scale;
      let has = false;
      for (let i = 0; i < shod.length && !has; i += 2) has = Math.abs(shod[i] - J.pelvis[0]) < 1.3 * k && Math.abs(shod[i + 1] - J.pelvis[1]) < 1.3 * k;
      if (has) continue;
      for (const l of J.legs) { const a = l.ankle, b = l.toe || a; shoe(a[0], a[1], b[0], b[1], a[2] / k - 0.14); }
    }
  }

  // The ball. Given outright through ball(), or else found in the scene,
  // since world.js hands contact() only the players.
  const ballC = new THREE.Vector4(), ballA = new THREE.Vector4();
  let given, ballMesh = null, ballIn = 0;
  const isBall = (o) => {
    const m = o.isMesh && o.material;
    return !!m && !m.transparent && (o.name === "football" || o.name === "ball" || (typeof m.customProgramCacheKey === "function" && /\|gx-ball(\||$)/.test(m.customProgramCacheKey())));
  };
  function findBall(top) {
    if ((ballMesh && ballMesh.parent) || --ballIn > 0) return ballMesh;
    ballMesh = null;
    ballIn = 60;
    // It hangs a level or two below the players' group.
    for (const a of top.children) for (const b of a.children) {
      if (isBall(b)) return (ballMesh = b);
      for (const c of b.children) {
        if (isBall(c)) return (ballMesh = c);
        for (const d of c.children) if (isBall(d)) return (ballMesh = d);
      }
    }
    return null;
  }
  function placeBall(top) {
    let x, y, z, ax, ay, az, len;
    const o = given === undefined ? findBall(top) : given && given.isObject3D ? given : null;
    if (o) {
      if (!o.parent || !shown(o)) { ballA.w = 0; return; }
      // Both football models are one unit long along local y.
      const m = o.matrixWorld.elements;
      len = Math.hypot(m[4], m[5], m[6]);
      x = m[12]; y = m[13]; z = m[14]; ax = m[4] / len; ay = m[5] / len; az = m[6] / len;
    } else if (given) {
      ({ x, y, z } = given); len = given.length || 0.31;
      [ax, ay, az] = given.axis || [0, 1, 0];
    } else { ballA.w = 0; return; }
    const r = 0.305 * len, low = z - (Math.abs(az) * 0.5 * len * 0.8 + r * Math.hypot(ax, ay) * 0.8);
    const k = 1 - THREE.MathUtils.smoothstep(low, 0.25, 0.8);
    ballC.set(x, y, z, r);
    ballA.set(ax * len * 0.5, ay * len * 0.5, az * len * 0.5, k);
  }

  // With a stamp (stamp.js) the GPU draws the blotches ahead of the scene
  // and `show` is handed the texture to read. A frame drawn without that
  // step is painted here as before.
  let stamp = null, show = null, onCpu = true;
  const stamped = (then) => { stamp.end(then); show(stamp.texture); };
  const use = (cpu) => {
    if (cpu === onCpu) return;
    onCpu = cpu;
    if (cpu) { dyn.data.fill(0); dyn.t.needsUpdate = true; empty = true; }
    show(cpu ? dyn.t : stamp.texture);
  };

  return {
    map: dyn.t, box, liveMap: trample.map, liveBox: trample.box, trample, bodies, shoes, limbs, ballC, ballA, placeBall,
    ball(b) { given = b; if (b === undefined) ballIn = 0; },
    // How wide and how deep the shade under each body is stamped.
    widen(k, w) { spread = k; weight = w; dirty = true; },
    set(l, s) { list = l || []; scale = s || 1; dirty = true; },
    clear() { trample.clear(); },
    // Nothing is owed until the next set(), so the unseen first frame
    // leaves the CPU map alone.
    stampWith(s, fn) { stamp = s; show = fn; use(false); dirty = list.length > 0; },
    // cx, cy: the middle of the ground in view. `then` is given when
    // painting ahead of the scene, where the GPU may stamp.
    paint(obj, cx, cy, tread, then) {
      if (!dirty) return;
      dirty = false;
      if (stamp) use(then === undefined);
      if (!list.length) {
        if (!onCpu) { stamp.begin(); stamped(then); return; }
        if (!empty) { dyn.data.fill(0); dyn.t.needsUpdate = true; empty = true; }
        return;
      }
      gather(obj);
      if (!onCpu) stamp.begin();
      else { if (!empty) dyn.data.fill(0); empty = false; }
      const ox = Math.round(cx * 2) / 2 - SIZE / 2, oy = Math.round(cy * 2) / 2 - SIZE / 2;
      box.set(ox, oy, 1 / SIZE, 0);
      const put = onCpu
        ? (x, y, rx, ry, ax, ay, k, c, run = 0) => blot(dyn.data, N, N, (x - ox) * PER, (y - oy) * PER, rx * PER, ry * PER, ax, ay, k, 2, c, run * PER)
        : (x, y, rx, ry, ax, ay, k, c, run = 0) => stamp.put((x - ox) * PER, (y - oy) * PER, rx * PER, ry * PER, ax, ay, k, c, run * PER);
      for (let i = 0; i < bodies.length; i += 4) {
        const k = bodies[i + 3], low = Math.max(0, 0.9 - bodies[i + 2]);
        const r = (0.72 + 0.2 * low) * k * spread;
        put(bodies[i], bodies[i + 1], r, r, 1, 0, weight, 0);
      }
      for (let i = 0; i < limbs.length; i += 7) {
        const x = limbs[i], y = limbs[i + 1], z = (limbs[i + 2] + limbs[i + 5]) / 2, r = limbs[i + 6];
        let ax = limbs[i + 3] - x, ay = limbs[i + 4] - y;
        const l = Math.hypot(ax, ay);
        if (l > 1e-3) { ax /= l; ay /= l; } else { ax = 1; ay = 0; }
        const cx = x + (ax * l) / 2, cy = y + (ay * l) / 2;
        const gap = Math.max(0, z - r), near = Math.max(0, 1 - gap / (0.6 * scale));
        if (near <= 0) continue;
        const wide = r * 1.3 + gap * 0.7 + 0.08;
        put(cx, cy, wide, wide, ax, ay, 0.55 * near * near, 0, l / 2);
        const tight = Math.max(0, 1 - gap / (0.15 * scale));
        if (tight > 0) put(cx, cy, r * 1.1 + 0.05, r * 1.1 + 0.05, ax, ay, 0.6 * tight, 1, l / 2);
      }
      for (let i = 0; i < shoes.length; i += 5) {
        const x = shoes[i], y = shoes[i + 1];
        let ax = shoes[i + 2] - x, ay = shoes[i + 3] - y;
        const l = Math.hypot(ax, ay) || 1; ax /= l; ay /= l;
        if (!ax && !ay) ay = 1;
        const lift = shoes[i + 4], g = (1 + lift * 2.5) * scale;
        const cx = x + ax * 0.1 * scale, cy = y + ay * 0.1 * scale;
        put(cx, cy, 0.3 * g, 0.25 * g, ax, ay, 0.75 * (1 - lift * 1.8), 0, 0.06 * scale);
        put(cx, cy, 0.19 * g, 0.17 * g, ax, ay, 0.9 * Math.max(0, 1 - lift * 4), 1, 0.09 * scale);
      }
      if (onCpu) dyn.t.needsUpdate = true; else stamped(then);
      if (tread) trample.step(bodies, shoes, limbs, list, scale);
    },
  };
}

export const touchPars = (W) => /* glsl */ `
float tBallD(vec2 p){
  vec2 r = p - uBall.xy, ax = uBallA.xy * 0.7;
  return clamp(dot(r, ax) / max(dot(ax, ax), 1e-6), -1.0, 1.0);
}
// x: sky left open by bodies, y: light left open right at the soles.
vec2 tOpen(vec2 p){
  vec2 c = textureLod(tDyn, (p - uDyn.xy) * uDyn.z, 0.0).rg;
  vec2 o = 1.0 - c;
  vec2 r = p - uBall.xy;
  if (uBallA.w > 0.0 && dot(r, r) < 4.0) {
    // Sky hidden by the ball, treated as a capsule: a tight core where it
    // touches and a soft skirt that widens and fades as it lifts.
    vec3 b = uBall.xyz + uBallA.xyz * 0.7 * tBallD(p);
    float z = max(b.z, uBall.w * 0.7);
    vec2 q = p - b.xy;
    float d = sqrt(dot(q, q) + z * z);
    float occ = uBall.w * uBall.w / (d * d) * (z / d);
    float wide = exp(-dot(q, q) / (uBall.w * uBall.w * 4.0 + z * z)) / (1.0 + z * z * 4.0);
    o.x *= 1.0 - saturate((occ * 1.8 + wide * 0.6) * uBallA.w) * 0.93;
    o.y *= 1.0 - saturate(occ * 1.6 * uBallA.w) * 0.8;
  }
  return o;
}
// The ball's own tight shadow where it meets the grass.
float tBallSun(vec2 p){
  vec2 r = p - uBall.xy;
  if (uBallA.w <= 0.0 || dot(r, r) > 2.25) return 1.0;
  vec2 sq = uBall.xy - uSunW.xy / max(uSunW.z, 0.3) * uBall.z;
  vec2 ax = uBallA.xy * 0.7;
  float tt = clamp(dot(p - sq, ax) / max(dot(ax, ax), 1e-6), -1.0, 1.0);
  float z = max(uBall.z + uBallA.z * 0.7 * tt, 0.02);
  float soft = uBall.w * (0.6 + 2.5 * z);
  return 1.0 - 0.8 * uBallA.w * (1.0 - smoothstep(uBall.w * 0.6, uBall.w + soft, distance(p, sq + ax * tt))) / (1.0 + 10.0 * z * z);
}`;

// In the ground's body. Sets op, con, sole, bNear.
export const touchGround = (W) => /* glsl */ `
vec2 op = tOpen(gp);
float con = saturate(1.0 - (1.0 - op.x) * ${W.contact});
float sole = mix(1.0, op.y * op.y * (1.5 - 0.5 * op.y), ${W.sole});
float bNear = uBallA.w * (1.0 - smoothstep(0.3, 0.9, distance(gp, uBall.xy)));`;

// In the ground's body. Sets `touch`, the share of direct light left.
export const touchSun = (W) => /* glsl */ `
float touch = mix(1.0, con, 0.42 + 0.28 * bNear) * mix(1.0, sole, 0.8);`;

// Floodlit snow hides white uniforms. A wider, cooler shade around each
// player sets them off it.
const overSnow = (W) => !!(W && W.snow && (W.night || ((W.wx && W.wx.night) || 0) >= 0.5));

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => (overSnow(W) ? {
  after: /* glsl */ `{
  // It levels off where several players stand together.
  float tAround = 1.0 - exp(-3.2 * (1.0 - op.x));
  tAround *= (1.0 - bNear) * mix(0.4, 1.0, smoothstep(4.5, 8.0, cameraPosition.z));
  lit *= mix(vec3(1.0), vec3(0.68, 0.71, 0.79), tAround);
}`,
} : {});
// Runtime state of this part (see turf.js).
export const part = (ctx) => {
  if (ctx && overSnow(ctx.W) && ctx.touch && ctx.touch.widen) ctx.touch.widen(1.4, 0.7);
  return null;
};
