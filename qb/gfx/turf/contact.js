// Sky hidden by bodies and cleats, stamped each frame into one small map
// around the view, and the trampled trail feet leave behind.
// r of the contact map: soft shade under the whole body. g: the tight dark
// where a sole, knee or fallen body meets the grass.
import { THREE } from "../render/shared.js";

function gray(n, m = n, ch = 1) {
  const data = new Uint8Array(n * m * ch);
  const t = new THREE.DataTexture(data, n, m, ch === 2 ? THREE.RGFormat : THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return { data, t };
}

// exp(-e) for e in 0..4, looked up.
const STEPS = 256, FALL = Float32Array.from({ length: 4 * STEPS + 2 }, (_, i) => Math.exp(-i / STEPS));
const REACH = Math.sqrt(4 / 1.2); // radii out to where e reaches 4

// A gaussian blotch, stretched along (ax, ay), laid over what is there.
// `run` lengthens it into a capsule.
function blot(data, w, h, cx, cy, rx, ry, ax, ay, k, ch = 1, c = 0, run = 0) {
  if (k <= 0.004) return;
  const A = rx * REACH, B = ry * REACH;
  const ex = Math.sqrt(A * A * ax * ax + B * B * ay * ay) + run * Math.abs(ax);
  const ey = Math.sqrt(A * A * ay * ay + B * B * ax * ax) + run * Math.abs(ay);
  const x0 = Math.max(1, Math.floor(cx - ex)), x1 = Math.min(w - 2, Math.ceil(cx + ex));
  const y0 = Math.max(1, Math.floor(cy - ey)), y1 = Math.min(h - 2, Math.ceil(cy + ey));
  const ix = 1 / rx, iy = 1 / ry, K = 1.2 * STEPS;
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy, dx = x0 + 0.5 - cx;
    let along = dx * ax + dy * ay, v = (dy * ax - dx * ay) * iy;
    const dv = -ay * iy;
    for (let x = x0, i = (y * w + x0) * ch + c; x <= x1; x++, i += ch, along += ax, v += dv) {
      const vv = v * v * K;
      if (vv >= 4 * STEPS) continue;
      const u = (along > run ? along - run : along < -run ? along + run : 0) * ix;
      const e = vv + u * u * K;
      if (e > 4 * STEPS) continue;
      const d = data[i];
      data[i] = Math.min(255, d + (255 - d) * k * FALL[e | 0] + 0.5);
    }
  }
}

const N = 512, SIZE = 40, PER = N / SIZE; // 7 cm texels
const LW = 192, LH = 360, LX = 56, LY = 124; // trample map over the field

export function createContact(centerX) {
  const dyn = gray(N, N, 2), live = gray(LW, LH);
  const box = new THREE.Vector4(0, 0, 0, 0);
  const liveBox = new THREE.Vector4(centerX - LX / 2, 50 - LY / 2, 1 / LX, 1 / LY);
  let list = [], scale = 1, dirty = true, empty = true, liveDirty = false, tick = 0;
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

  const last = new Float32Array(40 * 3).fill(NaN);
  return {
    map: dyn.t, box, liveMap: live.t, liveBox, ballC, ballA, placeBall,
    ball(b) { given = b; if (b === undefined) ballIn = 0; },
    set(l, s) { list = l || []; scale = s || 1; dirty = true; },
    clear() { live.data.fill(0); live.t.needsUpdate = true; last.fill(NaN); },
    // cx, cy: the middle of the ground in view.
    paint(obj, cx, cy, trample) {
      if (!dirty) return;
      dirty = false;
      if (!list.length) { if (!empty) { dyn.data.fill(0); dyn.t.needsUpdate = true; empty = true; } return; }
      gather(obj);
      if (!empty) dyn.data.fill(0);
      empty = false;
      const ox = Math.round(cx * 2) / 2 - SIZE / 2, oy = Math.round(cy * 2) / 2 - SIZE / 2;
      box.set(ox, oy, 1 / SIZE, 0);
      const put = (x, y, rx, ry, ax, ay, k, c, run = 0) => blot(dyn.data, N, N, (x - ox) * PER, (y - oy) * PER, rx * PER, ry * PER, ax, ay, k, 2, c, run * PER);
      for (let i = 0; i < bodies.length; i += 4) {
        const k = bodies[i + 3], low = Math.max(0, 0.9 - bodies[i + 2]);
        const r = (0.72 + 0.2 * low) * k;
        put(bodies[i], bodies[i + 1], r, r, 1, 0, 0.6, 0);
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
      dyn.t.needsUpdate = true;
      if (!trample) return;
      // A mark wherever a player has moved on a stride.
      for (let i = 0, n = 0; i < bodies.length && n < last.length; i += 4, n += 3) {
        const d = Math.hypot(bodies[i] - last[n], bodies[i + 1] - last[n + 1]);
        if (d < 0.7) continue;
        last[n] = bodies[i]; last[n + 1] = bodies[i + 1];
        if (d < 4) {
          blot(live.data, LW, LH, ((bodies[i] - liveBox.x) / LX) * LW, ((bodies[i + 1] - liveBox.y) / LY) * LH, 1.3, 1.3, 1, 0, 0.22);
          liveDirty = true;
        }
      }
      if (liveDirty && ++tick % 6 === 0) { live.t.needsUpdate = true; liveDirty = false; }
    },
  };
}
