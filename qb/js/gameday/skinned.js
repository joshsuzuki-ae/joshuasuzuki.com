import * as THREE from "./vendor/three.module.min.js";
import { solve, buildOf, ballInHands } from "./rig.js";
import { helmetShell, helmetMask, helmetStripe, SKIN, basis } from "./bodies.js";

// The players as one skinned character each: a real modeled body bent by a
// skeleton on the graphics card, where bodies.js sweeps its bodies in code.
// The character comes packed by scripts/qb-mocap/pack-model.mjs (see
// assets/CREDITS.md for where he is from). He is posed from the same joints
// the code-drawn bodies are: each bone is turned to point the way the
// matching part of the body points, so he can do everything they do, from
// either kind of motion.
//
// He comes in two weights. The whole body (about 14,000 triangles) is drawn
// for a player who is large on the screen. Everyone else, and every shadow,
// is drawn from the far copy (about 3,000), which moves on the same bones.

// The layer the far copy sits on while it is only there to cast its
// player's shadow. The scene's shadow cameras see this layer; the picture's
// camera doesn't.
export const SHADOW_LAYER = 1;

export async function loadModel(url) {
  const t0 = performance.now();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`player model: ${res.status}`);
  const model = parseModel(await res.arrayBuffer());
  model.ms = performance.now() - t0;
  return model;
}

// The packed character (an ArrayBuffer) as arrays ready to draw from.
export function parseModel(buf) {
  const len = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len)));
  const V = head.verts;
  let o = 4 + len;
  const qPos = new Int16Array(buf, o, V * 3);
  o += V * 6;
  const qNor = new Int8Array(buf, o, V * 3);
  o += V * 3;
  const zone = new Uint8Array(buf, o, V);
  o += V;
  const sj = new Uint8Array(buf, o, V * 4);
  o += V * 4;
  const sw = new Uint8Array(buf, o, V * 4);
  o += V * 4;
  const index = new Uint16Array(buf, o, head.tris * 3);
  o += head.tris * 6;
  const unpack = (q, n) => {
    const out = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) out[i] = head.min[i % 3] + ((q[i] + 32768) / 65535) * (head.max[i % 3] - head.min[i % 3]);
    return out;
  };
  // The number plates: a grid on the chest, then one on the back.
  const P = head.plate.u * head.plate.v * 2;
  const plate = { pos: unpack(new Int16Array(buf, o, P * 3), P), nor: new Int8Array(buf.slice(o + P * 6, o + P * 9)), sj: new Uint16Array(new Uint8Array(buf, o + P * 9, P * 4)), sw: new Uint8Array(buf.slice(o + P * 13, o + P * 17)) };
  o += P * 17;
  // The far copy, laid out like the body.
  const F = head.far.verts;
  const cut = (bytes) => buf.slice(o, (o += bytes));
  const far = { verts: F, tris: head.far.tris, pos: unpack(new Int16Array(cut(F * 6)), F), nor: new Int8Array(cut(F * 3)), zone: new Uint8Array(cut(F)), sj: new Uint16Array(new Uint8Array(cut(F * 4))), sw: new Uint8Array(cut(F * 4)), index: new Uint16Array(cut(head.far.tris * 6)) };
  if (o !== buf.byteLength) throw new Error(`player model: ${buf.byteLength - o} bytes left over`);
  return { head, verts: V, tris: head.tris, pos: unpack(qPos, V), nor: new Int8Array(qNor), zone: new Uint8Array(zone), sj: new Uint16Array(sj), sw: new Uint8Array(sw), index: new Uint16Array(index), plate, far, bytes: buf.byteLength, ms: 0 };
}

const V3 = () => new THREE.Vector3();
const a3 = (v) => new THREE.Vector3(v[0], v[1], v[2]);

// Unit axes from an aim direction and a pole: the aim, the pole made square
// to it, and their cross.
function frame(m, d, pole, e2, e3) {
  e3.crossVectors(d, pole);
  if (e3.lengthSq() < 1e-8) e3.set(0, 0, 1).cross(d);
  e3.normalize();
  e2.crossVectors(e3, d);
  return m.makeBasis(d, e2, e3);
}

// opts: { model, capacity, shadows, materials: { body, helmet, stripe, mask, number } }
export function createSkinned(opts) {
  const { model } = opts;
  const cap = opts.capacity || 22;
  const H = model.head;
  const nb = H.bones.length;
  const B = (name) => {
    const i = H.bones.findIndex((b) => b.name === name);
    if (i < 0) throw new Error(`the character has no bone named ${name}`);
    return i;
  };
  const parent = H.bones.map((b) => b.parent);
  const bq = H.bones.map((b) => new THREE.Quaternion(b.q[0], b.q[1], b.q[2], b.q[3]));
  const bp = H.bones.map((b) => a3(b.p));
  const lq = [];
  const lp = [];
  const inverses = [];
  const one = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < nb; i++) {
    const p = parent[i];
    if (p < 0) {
      lq[i] = bq[i].clone();
      lp[i] = bp[i].clone();
    } else {
      const inv = bq[p].clone().invert();
      lq[i] = inv.clone().multiply(bq[i]);
      lp[i] = bp[i].clone().sub(bp[p]).applyQuaternion(inv);
    }
    inverses[i] = new THREE.Matrix4().compose(bp[i], bq[i], one).invert();
  }

  // The bones that are aimed, each with the bone it points at and the line
  // that fixes its roll, as they are in the bind pose.
  const dirB = (a, b) => bp[B(b)].clone().sub(bp[B(a)]).normalize();
  const hipLine = dirB("thigh_l", "thigh_r");
  const shLine = dirB("upperarm_l", "upperarm_r");
  const hinge = (a, b, c, spare) => {
    const h = V3().crossVectors(dirB(a, b), dirB(b, c));
    return h.length() > 0.03 ? h.normalize() : spare.clone().normalize();
  };
  const tm = new THREE.Matrix4();
  const e2 = V3();
  const e3 = V3();
  const aimed = [];
  const aim = (name, d, pole, key) => {
    const m = frame(new THREE.Matrix4(), d.clone(), pole.clone(), V3(), V3());
    aimed.push({ i: B(name), inv: m.clone().transpose(), key });
  };
  aim("pelvis", dirB("pelvis", "spine_01"), hipLine, "pelvis");
  aim("spine_01", dirB("spine_01", "spine_02"), hipLine, "spine1");
  aim("spine_02", dirB("spine_02", "spine_03"), hipLine, "spine2");
  aim("spine_03", dirB("spine_03", "neck_01"), shLine, "chest");
  aim("neck_01", dirB("neck_01", "Head"), shLine, "neck");
  aim("Head", new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0), "head");
  const limb = [];
  for (const s of ["l", "r"]) {
    const side = s === "l" ? 0 : 1;
    const legH = hinge(`thigh_${s}`, `calf_${s}`, `foot_${s}`, new THREE.Vector3(0, 1, 0));
    const armH = hinge(`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, V3().crossVectors(dirB(`upperarm_${s}`, `lowerarm_${s}`), new THREE.Vector3(1, 0, 0)));
    aim(`upperarm_${s}`, dirB(`upperarm_${s}`, `lowerarm_${s}`), armH, `arm${side}a`);
    aim(`lowerarm_${s}`, dirB(`lowerarm_${s}`, `hand_${s}`), armH, `arm${side}b`);
    aim(`thigh_${s}`, dirB(`thigh_${s}`, `calf_${s}`), legH, `leg${side}a`);
    aim(`calf_${s}`, dirB(`calf_${s}`, `foot_${s}`), legH, `leg${side}b`);
    aim(`foot_${s}`, dirB(`foot_${s}`, `ball_${s}`), legH, `leg${side}c`);
    limb[side] = { legH, armH, thigh: dirB(`thigh_${s}`, `calf_${s}`), upper: dirB(`upperarm_${s}`, `lowerarm_${s}`), iThigh: B(`thigh_${s}`), iCalf: B(`calf_${s}`), iFoot: B(`foot_${s}`), iHand: B(`hand_${s}`), iPalm: B(`middle_01_${s}`) };
  }
  const byBone = new Array(nb).fill(null);
  for (const a of aimed) byBone[a.i] = a;
  const iPelvis = B("pelvis");
  const iHead = B("Head");
  const iChest = B("spine_03");

  // Where the middle of his head is, from the vertices the head bone moves.
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity);
  const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const v = V3();
  const chin = bp[iHead].z + 0.02;
  for (let n = 0; n < H.verts; n++) {
    if (model.sj[n * 4] !== iHead || model.zone[n] === 6) continue;
    v.set(model.pos[n * 3], model.pos[n * 3 + 1], model.pos[n * 3 + 2]);
    if (v.z < chin) continue;
    lo.min(v);
    hi.max(v);
  }
  const headMid = lo.clone().add(hi).multiplyScalar(0.5);
  const headLocal = headMid.clone().sub(bp[iHead]).applyQuaternion(bq[iHead].clone().invert());
  const helmetR = Math.max(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z) * 0.5 * 1.27;

  const group = new THREE.Group();
  // What every player's copy of a body shares: all but where its corners are
  // (his build) and what color they are (his uniform).
  const shared = (m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("normal", new THREE.BufferAttribute(m.nor, 3, true));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(m.sj, 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(m.sw, 4, true));
    g.setIndex(new THREE.BufferAttribute(m.index, 1));
    return g;
  };
  const base = shared(model);
  const farBase = shared(model.far);

  // The number plates, as one more small skinned mesh a player.
  const PU = H.plate.u;
  const PV = H.plate.v;
  const plates = new THREE.BufferGeometry();
  plates.setAttribute("normal", new THREE.BufferAttribute(model.plate.nor, 3, true));
  plates.setAttribute("skinIndex", new THREE.BufferAttribute(model.plate.sj, 4));
  plates.setAttribute("skinWeight", new THREE.BufferAttribute(model.plate.sw, 4, true));
  const pi = [];
  for (let f = 0; f < 2; f++)
    for (let y = 0; y < PV - 1; y++)
      for (let x = 0; x < PU - 1; x++) {
        const a = f * PU * PV + y * PU + x;
        pi.push(a, a + 1, a + PU, a + 1, a + PU + 1, a + PU);
      }
  plates.setIndex(pi);

  // Body types. There is one character, so a lineman is that character with
  // his trunk made wider and deeper (most of all at the waist, which on this
  // model is an athlete's) and his limbs thicker, each about the bone it
  // hangs on. In the bind pose he stands upright with his arms straight out.
  const TRUNK = 1;
  const ARM = 2;
  const LEG = 3;
  const partOf = H.bones.map((b) => (/^(pelvis|spine_)/.test(b.name) ? TRUNK : /^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/.test(b.name) ? ARM : /^(thigh|calf)/.test(b.name) ? LEG : 0));
  const zHip = bp[B("pelvis")].z;
  const zSh = bp[B("upperarm_l")].z;
  const bump = (z) => {
    const t = Math.max(0, Math.min(1, (z - zHip + 0.08) / (zSh - 0.1 - zHip + 0.08)));
    return Math.sin(t * Math.PI) ** 1.5;
  };
  const shapes = new Map();
  function shapeOf(b) {
    const key = `${b.w}:${b.d}:${b.limb}`;
    let sh = shapes.get(key);
    if (sh) return sh;
    const wide = 1 + (b.w - 1) * 0.7;
    const deep = 1 + (b.d - 1) * 0.6;
    const thick = 1 + (b.limb - 1) * 0.8;
    const bend = (src, sj, sw, n) => {
      const out = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const x = src[i * 3];
        const y = src[i * 3 + 1];
        const z = src[i * 3 + 2];
        const waist = bump(z);
        // Past the breastbone's side the trunk only moves out, so the arms
        // ride out with it.
        const out1 = Math.sign(y) * Math.min(Math.abs(y), 0.13) * (wide * (1 + (b.w - 1) * 0.8 * waist) - 1);
        let nx = 0;
        let ny = 0;
        let nz = 0;
        for (let k = 0; k < 4; k++) {
          const w = sw[i * 4 + k] / 255;
          if (!w) continue;
          const j = sj[i * 4 + k];
          const part = partOf[j];
          const a = bp[j];
          if (part === TRUNK) {
            nx += w * (-0.02 + (x + 0.02) * deep * (1 + (b.d - 1) * 0.9 * waist));
            ny += w * (y + out1);
            nz += w * z;
          } else if (part === ARM) {
            nx += w * (a.x + (x - a.x) * thick);
            ny += w * (y + out1);
            nz += w * (a.z + (z - a.z) * thick);
          } else if (part === LEG) {
            nx += w * (a.x + (x - a.x) * thick);
            ny += w * (a.y + (y - a.y) * thick);
            nz += w * z;
          } else {
            nx += w * x;
            ny += w * y;
            nz += w * z;
          }
        }
        out[i * 3] = nx;
        out[i * 3 + 1] = ny;
        out[i * 3 + 2] = nz;
      }
      return new THREE.BufferAttribute(out, 3);
    };
    sh = { key, body: bend(model.pos, model.sj, model.sw, H.verts), far: bend(model.far.pos, model.far.sj, model.far.sw, model.far.verts), plate: bend(model.plate.pos, model.plate.sj, model.plate.sw, PU * PV * 2) };
    shapes.set(key, sh);
    return sh;
  }

  const inst = (g, mat) => {
    const m = new THREE.InstancedMesh(g, mat, cap);
    m.frustumCulled = false;
    m.castShadow = !!opts.shadows;
    m.count = 0;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(m);
    return m;
  };
  const shell = inst(helmetShell(), opts.materials.helmet);
  const mask = inst(helmetMask(), opts.materials.mask);
  const stripe = inst(helmetStripe(), opts.materials.stripe || opts.materials.helmet);

  const pool = [];
  function player(n) {
    if (pool[n]) return pool[n];
    const bones = H.bones.map((b, i) => {
      const bone = new THREE.Bone();
      bone.name = b.name;
      bone.position.copy(lp[i]);
      bone.quaternion.copy(lq[i]);
      return bone;
    });
    const holder = new THREE.Group();
    bones.forEach((b, i) => (parent[i] < 0 ? holder : bones[parent[i]]).add(b));
    const skeleton = new THREE.Skeleton(bones, inverses);
    // One of the two bodies, on this player's bones.
    const body = (from, verts) => {
      const geo = new THREE.BufferGeometry();
      for (const name of ["normal", "skinIndex", "skinWeight"]) geo.setAttribute(name, from.attributes[name]);
      geo.setIndex(from.index);
      const color = new THREE.BufferAttribute(new Float32Array(verts * 3), 3);
      geo.setAttribute("color", color);
      const mesh = new THREE.SkinnedMesh(geo, opts.materials.body);
      mesh.frustumCulled = false;
      mesh.receiveShadow = !!opts.shadows;
      mesh.bind(skeleton, new THREE.Matrix4());
      group.add(mesh);
      return { mesh, color };
    };
    group.add(holder);
    // The far copy casts the shadow whichever body is drawn. The whole body
    // is made the first time he is large enough on the screen to need it.
    const far = body(farBase, model.far.verts);
    far.mesh.castShadow = !!opts.shadows;
    const pg = new THREE.BufferGeometry();
    for (const name of ["normal", "skinIndex", "skinWeight"]) pg.setAttribute(name, plates.attributes[name]);
    pg.setIndex(plates.index);
    const uv = new THREE.BufferAttribute(new Float32Array(PU * PV * 4), 2);
    pg.setAttribute("uv", uv);
    const number = new THREE.SkinnedMesh(pg, opts.materials.number);
    number.frustumCulled = false;
    number.bind(skeleton, new THREE.Matrix4());
    group.add(number);
    return (pool[n] = { bones, holder, far, near: null, makeNear: () => body(base, H.verts), number, uv, key: "" });
  }

  const tmpC = new THREE.Color();
  // His build and his uniform on one of his bodies.
  function wear(part, it, m, position) {
    const u = it.uni;
    part.mesh.geometry.setAttribute("position", position);
    const skin = u.skin || SKIN[it.build.skin];
    const pal = [u.pants, u.socks, u.jersey, skin, u.shoe || "#16181c", u.glove || skin, "#1c120c"].map((c) => {
      tmpC.set(c);
      return [tmpC.r, tmpC.g, tmpC.b];
    });
    const arr = part.color.array;
    for (let n = 0; n < m.verts; n++) {
      const c = pal[m.zone[n]];
      arr[n * 3] = c[0];
      arr[n * 3 + 1] = c[1];
      arr[n * 3 + 2] = c[2];
    }
    part.color.needsUpdate = true;
  }
  function paint(pl, it) {
    const sh = shapeOf(it.build);
    wear(pl.far, it, model.far, sh.far);
    if (pl.near) wear(pl.near, it, model, sh.body);
    pl.number.geometry.setAttribute("position", sh.plate);
    // His number's cell on the sheet (see bodies.js), on both plates.
    const num = Math.max(0, Math.min(99, it.p.num || 0));
    const cu = (num % 10) / 20 + (it.p.side === "D" ? 0.5 : 0);
    const cv = 1 - (Math.floor(num / 10) + 1) / 10;
    let q = 0;
    for (let f = 0; f < 2; f++)
      for (let y = 0; y < PV; y++)
        for (let x = 0; x < PU; x++) {
          pl.uv.array[q++] = cu + (x / (PU - 1)) * 0.05;
          pl.uv.array[q++] = cv + (y / (PV - 1)) * 0.1;
        }
    pl.uv.needsUpdate = true;
  }

  const qw = Array.from({ length: nb }, () => new THREE.Quaternion());
  const pw = Array.from({ length: nb }, () => V3());
  const qa = new THREE.Quaternion();
  const qPelvis = new THREE.Quaternion();
  const qChest = new THREE.Quaternion();
  const qs = new THREE.Quaternion();
  const d = V3();
  const d2 = V3();
  const pole = V3();
  const t1 = V3();
  const t2 = V3();
  const M = new THREE.Matrix4();
  const info = new Map();
  const drawn = { near: 0, far: 0 };
  const mix = (out, a, b, k) => out.set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k).normalize();
  const dirOf = (out, a, b) => out.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();

  // The knee's or elbow's axis: square to the two bones where the joint is
  // bent, and where it is straight, wherever the limb's swing from the bind
  // pose leaves it.
  function bend(out, first, second, bindFirst, bindHinge, body) {
    out.crossVectors(first, second);
    t1.copy(bindFirst).applyQuaternion(body);
    qs.setFromUnitVectors(t1, first);
    t2.copy(bindHinge).applyQuaternion(body).applyQuaternion(qs);
    return out.addScaledVector(t2, 0.35).normalize();
  }

  // list: as bodies.update takes it, and each item's `near` says he is large
  // enough on the screen for the whole body. Returns the same Map.
  function update(list, scale = 1) {
    info.clear();
    drawn.near = 0;
    drawn.far = 0;
    list.forEach((it, n) => {
      const p = it.p;
      const b = it.build || (it.build = buildOf(p));
      const J = it.J || solve(it.pose, p, b, scale, it.x ?? p.x, it.y ?? p.y);
      const k = J.k;
      const pl = player(n);
      const key = `${p.id}:${p.num}:${p.side}:${it.uni.jersey}:${it.uni.pants}:${it.uni.socks}:${b.w}:${b.d}:${b.limb}`;
      if (key !== pl.key) {
        pl.key = key;
        paint(pl, it);
      }
      if (it.near && !pl.near) {
        pl.near = pl.makeNear();
        wear(pl.near, it, model, shapeOf(b).body);
      }
      // One body in the picture; the far copy alone in the shadow pass.
      const near = !!it.near;
      if (pl.near) pl.near.mesh.visible = near;
      pl.far.mesh.visible = true;
      pl.far.mesh.layers.mask = near ? 1 << SHADOW_LAYER : 1 | (1 << SHADOW_LAYER);
      drawn[near ? "near" : "far"]++;
      pl.number.visible = true;
      pl.holder.scale.setScalar(k);

      // What each aimed bone points along, and the line that fixes its roll.
      const want = {};
      const set = (name, aimTo, poleTo) => (want[name] = [aimTo.clone(), poleTo.clone()]);
      const spine = a3(J.spine);
      const hipR = a3(J.hipRight);
      const shR = a3(J.right);
      const up = a3(J.headUp);
      const fw = a3(J.headFwd);
      const headR = V3().crossVectors(fw, up).normalize();
      set("pelvis", spine, hipR);
      set("spine1", spine, mix(V3(), J.hipRight, J.right, 0.33));
      set("spine2", spine, mix(V3(), J.hipRight, J.right, 0.66));
      set("chest", spine, shR);
      set("neck", mix(V3(), J.spine, J.headUp, 0.5), mix(V3(), J.right, [headR.x, headR.y, headR.z], 0.5));
      set("head", up, headR);

      for (let i = 0; i < nb; i++) {
        const a = byBone[i];
        const par = parent[i];
        if (a) {
          if (a.key.startsWith("leg") || a.key.startsWith("arm")) {
            // Limbs are worked out once the body they hang from is known.
            const side = Number(a.key[3]);
            const L = limb[side];
            if (a.key.endsWith("a")) {
              if (a.key.startsWith("leg")) {
                const leg = J.legs[side];
                dirOf(d, leg.hip, leg.knee);
                dirOf(d2, leg.knee, leg.ankle);
                bend(pole, d, d2, L.thigh, L.legH, qPelvis);
                want[`leg${side}a`] = [d.clone(), pole.clone()];
                want[`leg${side}b`] = [d2.clone(), pole.clone()];
                want[`leg${side}c`] = [dirOf(V3(), leg.ankle, leg.toe), pole.clone()];
              } else {
                const arm = J.arms[side];
                dirOf(d, arm.sh, arm.elbow);
                dirOf(d2, arm.elbow, arm.hand);
                bend(pole, d, d2, L.upper, L.armH, qChest);
                want[`arm${side}a`] = [d.clone(), pole.clone()];
                want[`arm${side}b`] = [d2.clone(), pole.clone()];
              }
            }
          }
          const [aimTo, poleTo] = want[a.key];
          frame(tm, aimTo, poleTo, e2, e3).multiply(a.inv);
          qa.setFromRotationMatrix(tm);
          qw[i].copy(qa).multiply(bq[i]);
          if (a.key === "pelvis") qPelvis.copy(qa);
          else if (a.key === "chest") qChest.copy(qa);
        } else if (par < 0) qw[i].copy(bq[i]);
        else qw[i].copy(qw[par]).multiply(lq[i]);
        const bone = pl.bones[i];
        if (par < 0) {
          bone.quaternion.copy(qw[i]);
          pw[i].copy(bp[i]);
        } else {
          bone.quaternion.copy(qw[par]).invert().multiply(qw[i]);
          if (i === iPelvis) pw[i].set(J.pelvis[0] / k, J.pelvis[1] / k, J.pelvis[2] / k);
          else pw[i].copy(lp[i]).applyQuaternion(qw[par]).add(pw[par]);
        }
      }
      // His lower foot goes where the joints have theirs.
      const dz = Math.min(J.legs[0].ankle[2], J.legs[1].ankle[2]) / k - Math.min(pw[limb[0].iFoot].z, pw[limb[1].iFoot].z);
      for (let i = iPelvis; i < nb; i++) pw[i].z += dz;
      const pp = parent[iPelvis];
      pl.bones[iPelvis].position.copy(pw[iPelvis]).sub(pw[pp]).applyQuaternion(qa.copy(qw[pp]).invert());

      // Helmet, on his own head.
      const hr = helmetR * k;
      const hc = t1.copy(headLocal).applyQuaternion(qw[iHead]).add(pw[iHead]).multiplyScalar(k);
      const hs = it.headless ? 0 : hr;
      const rt = [headR.x, headR.y, headR.z];
      const u2 = [up.x, up.y, up.z];
      const f3 = [fw.x, fw.y, fw.z];
      basis(M, rt, u2, f3, hs, hs, hs, hc.x, hc.y, hc.z);
      shell.setMatrixAt(n, M);
      shell.setColorAt(n, tmpC.set(it.uni.helmet));
      mask.setMatrixAt(n, M);
      mask.setColorAt(n, tmpC.set(it.uni.mask));
      stripe.setMatrixAt(n, M);
      stripe.setColorAt(n, tmpC.set(it.uni.stripe));

      const palm = (s) => {
        const w = pw[limb[s].iHand];
        const m = pw[limb[s].iPalm];
        return [(w.x + (m.x - w.x) * 0.8) * k, (w.y + (m.y - w.y) * 0.8) * k, (w.z + (m.z - w.z) * 0.8) * k];
      };
      const hands = [palm(0), palm(1)];
      info.set(p.id, {
        head: [hc.x, hc.y, hc.z + hr * 1.25],
        eye: [hc.x + fw.x * hr * 0.55, hc.y + fw.y * hr * 0.55, hc.z + fw.z * hr * 0.55 + hr * 0.1],
        look: f3,
        chest: [pw[iChest].x * k, pw[iChest].y * k, pw[iChest].z * k],
        hands,
        ball: ballInHands({ arms: [{ hand: hands[0] }, { hand: hands[1] }] }, it.pose),
        kind: it.pose.kind,
      });
    });
    for (let n = list.length; n < pool.length; n++)
      if (pool[n]) {
        pool[n].far.mesh.visible = false;
        if (pool[n].near) pool[n].near.mesh.visible = false;
        pool[n].number.visible = false;
      }
    for (const m of [shell, mask, stripe]) {
      m.count = list.length;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    group.visible = list.length > 0;
    return info;
  }

  // drawn: how many players the last update drew from each body.
  return { group, update, info, drawn, triangles: H.tris, farTriangles: model.far.tris, bones: nb };
}
