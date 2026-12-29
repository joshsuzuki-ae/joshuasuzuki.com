// Sky hidden by bodies and cleats, stamped each frame into one small map
// around the view, and the trampled trail feet leave behind.
import { THREE } from "../../render/shared.js";

function gray(n, m = n) {
  const data = new Uint8Array(n * m);
  const t = new THREE.DataTexture(data, n, m, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return { data, t };
}

// A gaussian blotch, stretched along (ax, ay), laid over what is there.
function blot(data, w, h, cx, cy, rx, ry, ax, ay, k) {
  const R = Math.max(rx, ry) * 1.6;
  const x0 = Math.max(1, Math.floor(cx - R)), x1 = Math.min(w - 2, Math.ceil(cx + R));
  const y0 = Math.max(1, Math.floor(cy - R)), y1 = Math.min(h - 2, Math.ceil(cy + R));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
    const u = (dx * ax + dy * ay) / rx, v = (dy * ax - dx * ay) / ry;
    const e = (u * u + v * v) * 1.2;
    if (e > 4) continue;
    const i = (y * w + x);
    data[i] = Math.min(255, data[i] + (255 - data[i]) * k * Math.exp(-e));
  }
}

const N = 512, SIZE = 40, PER = N / SIZE; // 7 cm texels
const LW = 192, LH = 360, LX = 56, LY = 124; // trample map over the field

export function createContact(centerX) {
  const dyn = gray(N), live = gray(LW, LH);
  const box = new THREE.Vector4(0, 0, 0, 0);
  const liveBox = new THREE.Vector4(centerX - LX / 2, 50 - LY / 2, 1 / LX, 1 / LY);
  let list = [], scale = 1, dirty = true, empty = true, liveDirty = false, tick = 0;
  let bones = null, scanIn = 0;
  const bodies = [], shoes = [];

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
    bodies.length = 0; shoes.length = 0;
    const shoe = (x, y, tx, ty, lift) => { if (lift < 0.5) shoes.push(x, y, tx, ty, Math.max(0, lift)); };
    let any = false;
    for (const it of list) {
      if (!it || it.hideBody) continue;
      const J = it.J;
      const x = J ? J.pelvis[0] : it.x, y = J ? J.pelvis[1] : it.y, z = J ? J.pelvis[2] : 1;
      bodies.push(x, y, z);
      if (it.feet) for (const f of it.feet) shoe(f[0], f[1], f[0], f[1] + 0.12, f[2] - 0.1);
      else if (J && J.legs) any = true;
    }
    if (!any) return;
    const rigs = findFeet(obj);
    if (rigs.length) {
      for (const { foot, ball } of rigs) {
        const a = foot.matrixWorld.elements, b = (ball || foot).matrixWorld.elements;
        // Only cleats under one of the listed players.
        let mine = false;
        for (let i = 0; i < bodies.length && !mine; i += 3) mine = Math.abs(bodies[i] - a[12]) < 1.6 && Math.abs(bodies[i + 1] - a[13]) < 1.6;
        if (mine && shown(foot)) shoe(a[12], a[13], b[12], b[13], Math.min(a[14] - 0.12, b[14] - 0.05));
      }
    } else for (const it of list) {
      if (!it || it.hideBody || !it.J || !it.J.legs) continue;
      for (const l of it.J.legs) { const a = l.ankle, b = l.toe || a; shoe(a[0], a[1], b[0], b[1], a[2] - 0.14); }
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
      for (let i = 0; i < bodies.length; i += 3) {
        const r = (0.7 + 0.25 * Math.max(0, 0.8 - bodies[i + 2])) * scale * PER;
        blot(dyn.data, N, N, (bodies[i] - ox) * PER, (bodies[i + 1] - oy) * PER, r, r, 1, 0, 0.62);
      }
      for (let i = 0; i < shoes.length; i += 5) {
        const x = shoes[i], y = shoes[i + 1];
        let ax = shoes[i + 2] - x, ay = shoes[i + 3] - y;
        const l = Math.hypot(ax, ay) || 1; ax /= l; ay /= l;
        if (!ax && !ay) ay = 1;
        const lift = shoes[i + 4], g = 1 + lift * 2.5;
        blot(dyn.data, N, N, (x + ax * 0.06 - ox) * PER, (y + ay * 0.06 - oy) * PER, 0.26 * g * PER, 0.16 * g * PER, ax, ay, 0.8 * (1 - lift * 1.8));
      }
      dyn.t.needsUpdate = true;
      if (!trample) return;
      // A mark wherever a player has moved on a stride.
      for (let i = 0, n = 0; i < bodies.length && n < last.length; i += 3, n += 3) {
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
