import * as THREE from "./vendor/three.module.min.js";
import { solve, buildOf, ballInHands } from "./rig.js";
import { dressOf, gearOf } from "./looks.js";
import { helmetShell, helmetStripe, basis } from "./bodies.js";
import { helmetChinstrap, createGearLayer } from "./gear.js";
import { shadeBody, shadeHelmet, shadeNumbers, surfOf } from "./player-shade.js";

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
//
// The bones are numbers, not three.js Bones: a frame moves some 1,400 of
// them, and as objects each would be turned to its parent's space, made a
// matrix and turned back again. update() has each one where it belongs in
// the world already, so it writes the matrices the graphics card reads.

// The layer the far copy sits on while it is only there to cast its
// player's shadow. The scene's shadow cameras see this layer; the picture's
// camera doesn't.
export const SHADOW_LAYER = 1;
// What the head bone of the player the camera sits in is scaled by: small
// enough that nothing of it is seen, and not zero, so its normals stay real.
const NO_HEAD = 0.001;

export async function loadModel(url, opts) {
  const t0 = performance.now();
  const res = await (opts ? fetch(url, opts) : fetch(url));
  if (!res.ok) throw new Error(`player model: ${res.status}`);
  const model = parseModel(await res.arrayBuffer());
  model.ms = performance.now() - t0;
  return model;
}

// The packed character (an ArrayBuffer) as arrays ready to draw from.
export function parseModel(buf) {
  const len = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len)));
  let o = 4 + len;
  const cut = (bytes) => buf.slice(o, (o += bytes));
  const unpack = (q, n) => {
    const out = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) out[i] = head.min[i % 3] + ((q[i] + 32768) / 65535) * (head.max[i % 3] - head.min[i % 3]);
    return out;
  };
  // A body: where each corner is, the way it faces, the part of the uniform
  // it wears, how much of the light reaches it, the bones it follows and by
  // how much, then the triangles.
  const body = (verts, tris) => ({ verts, tris, pos: unpack(new Int16Array(cut(verts * 6)), verts), nor: new Int8Array(cut(verts * 3)), zone: new Uint8Array(cut(verts)), shade: new Uint8Array(cut(verts)), sj: new Uint16Array(new Uint8Array(cut(verts * 4))), sw: new Uint8Array(cut(verts * 4)), index: new Uint16Array(cut(tris * 6)) });
  const whole = body(head.verts, head.tris);
  // The number plates: a grid on the chest, then one on the back.
  const P = head.plate.u * head.plate.v * 2;
  const plate = { pos: unpack(new Int16Array(cut(P * 6)), P), nor: new Int8Array(cut(P * 3)), sj: new Uint16Array(new Uint8Array(cut(P * 4))), sw: new Uint8Array(cut(P * 4)) };
  // The far copy, laid out like the body.
  const far = body(head.far.verts, head.far.tris);
  if (o !== buf.byteLength) throw new Error(`player model: ${buf.byteLength - o} bytes left over`);
  return { head, ...whole, plate, far, bytes: buf.byteLength, ms: 0 };
}

// How far along the hand, from the wrist to the first knuckle of the middle
// finger, the palm's middle is.
const PALM = 0.8;
// How far each knuckle bends, from the palm out, in radians: a hand hanging
// open, and one closed round a football.
const CURL = { open: [0.42, 0.56, 0.4], ball: [0.62, 0.8, 0.55], thumbOpen: [0.16, 0.22, 0.2], thumbBall: [0.38, 0.3, 0.25] };
// The same for a hand seen from his own helmet, at a curl of 1.
const HELD_CURL = [0.95, 1.15, 0.75];
const HELD_THUMB = [0.5, 0.5, 0.45];
// The poses in which he has the ball in his hands.
const HOLDS = { carry: 1, pocket: 1, load: 1, ride: 1 };

const V3 = () => new THREE.Vector3();
const a3 = (v) => new THREE.Vector3(v[0], v[1], v[2]);

// Bone matrices as three.js hands them to its skinning: a skeleton of `count`
// bones it has nothing to work out for. Whoever writes boneMatrices sets
// boneTexture.needsUpdate, once a frame however many meshes are on it.
const UNMOVED = new THREE.Matrix4();
class BoneSheet extends THREE.Skeleton {
  constructor(count) {
    super(new Array(count).fill(null), new Array(count).fill(UNMOVED));
    this.computeBoneTexture();
  }
  update() {}
}
// Never culled, and nothing for three.js to measure: asked how big a skinned
// mesh is (to sort it) it would bend every corner of it in code.
function still(mesh) {
  mesh.frustumCulled = false;
  mesh.boundingSphere = new THREE.Sphere();
}

// Unit axes from an aim direction and a pole: the aim, the pole made square
// to it, and their cross.
function frame(m, d, pole, e2, e3) {
  e3.crossVectors(d, pole);
  if (e3.lengthSq() < 1e-8) e3.set(0, 0, 1).cross(d);
  e3.normalize();
  e2.crossVectors(e3, d);
  return m.makeBasis(d, e2, e3);
}

// opts: { model, capacity, shadows, materials: { body, helmet, stripe, mask },
// numbers: { material, version, cell(side, num) } }. numbers.cell says where
// a player's number is on the material's sheet, as [u, v, width, height],
// and numbers.version changes when the sheet has been painted again.
export function createSkinned(opts) {
  const { model } = opts;
  // (weight-buffers.js: keeps what is drawn on the graphics card alone.)
  const store = opts.store || null;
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
  const bi = bq.map((q) => q.clone().invert());
  const bp = H.bones.map((b) => a3(b.p));
  const lq = [];
  const lp = [];
  for (let i = 0; i < nb; i++) {
    const p = parent[i];
    if (p < 0) {
      lq[i] = bq[i].clone();
      lp[i] = bp[i].clone();
    } else {
      lq[i] = bi[p].clone().multiply(bq[i]);
      lp[i] = bp[i].clone().sub(bp[p]).applyQuaternion(bi[p]);
    }
  }

  // The bones that are aimed. inv undoes how each lies in the bind pose (the
  // bone it points at, and the line that fixes its roll); to and pole are
  // where it points and its roll now. first: the first bone of an arm or a
  // leg, whose whole limb is worked out when it is reached.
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
  const byBone = new Array(nb).fill(null);
  const aim = (name, d, pole, first = "", side = 0) => {
    const m = frame(new THREE.Matrix4(), d.clone(), pole.clone(), V3(), V3());
    return (byBone[B(name)] = { inv: new THREE.Quaternion().setFromRotationMatrix(m).invert(), first, side, to: V3(), pole: V3() });
  };
  const trunk = {
    pelvis: aim("pelvis", dirB("pelvis", "spine_01"), hipLine),
    spine1: aim("spine_01", dirB("spine_01", "spine_02"), hipLine),
    spine2: aim("spine_02", dirB("spine_02", "spine_03"), hipLine),
    chest: aim("spine_03", dirB("spine_03", "neck_01"), shLine),
    neck: aim("neck_01", dirB("neck_01", "Head"), shLine),
    head: aim("Head", new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)),
  };
  const limb = [];
  for (const s of ["l", "r"]) {
    const side = s === "l" ? 0 : 1;
    const legH = hinge(`thigh_${s}`, `calf_${s}`, `foot_${s}`, new THREE.Vector3(0, 1, 0));
    const armH = hinge(`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, V3().crossVectors(dirB(`upperarm_${s}`, `lowerarm_${s}`), new THREE.Vector3(1, 0, 0)));
    const arm = [aim(`upperarm_${s}`, dirB(`upperarm_${s}`, `lowerarm_${s}`), armH, "arm", side), aim(`lowerarm_${s}`, dirB(`lowerarm_${s}`, `hand_${s}`), armH)];
    const leg = [aim(`thigh_${s}`, dirB(`thigh_${s}`, `calf_${s}`), legH, "leg", side), aim(`calf_${s}`, dirB(`calf_${s}`, `foot_${s}`), legH), aim(`foot_${s}`, dirB(`foot_${s}`, `ball_${s}`), legH)];
    // His arm from the shoulder to the elbow, and from there to the middle
    // of his palm, which is the point the joints call his hand.
    const span = (a, b) => bp[B(a)].distanceTo(bp[B(b)]);
    limb[side] = { arm, leg, legH, armH, thigh: dirB(`thigh_${s}`, `calf_${s}`), upper: dirB(`upperarm_${s}`, `lowerarm_${s}`), iThigh: B(`thigh_${s}`), iCalf: B(`calf_${s}`), iFoot: B(`foot_${s}`), iHand: B(`hand_${s}`), iPalm: B(`middle_01_${s}`), thighLen: span(`thigh_${s}`, `calf_${s}`), shinLen: span(`calf_${s}`, `foot_${s}`), upperLen: span(`upperarm_${s}`, `lowerarm_${s}`), foreLen: span(`lowerarm_${s}`, `hand_${s}`) + span(`hand_${s}`, `middle_01_${s}`) * PALM };
  }

  // Fingers. Each knuckle bends about the line across the finger, toward the
  // palm; the thumb's bend toward the palm's middle. finger[i], for a finger
  // bone: which hand, which knuckle (0 is the one at the palm), whether it is
  // the thumb, and that line in the bone's own space.
  const finger = new Array(nb).fill(null);
  for (const s of ["l", "r"]) {
    const side = s === "l" ? 0 : 1;
    const hand = bp[B(`hand_${s}`)];
    const across = V3().crossVectors(V3().subVectors(bp[B(`index_01_${s}`)], hand), V3().subVectors(bp[B(`pinky_01_${s}`)], hand)).normalize();
    // Out of the palm is the side the thumb hangs on.
    const palmOut = across.dot(V3().subVectors(bp[B(`thumb_03_${s}`)], hand)) > 0 ? across : across.negate();
    const middle = V3().addVectors(bp[B(`middle_01_${s}`)], hand).multiplyScalar(0.5).addScaledVector(palmOut, 0.04);
    for (const name of ["index", "middle", "ring", "pinky", "thumb"])
      for (let j = 0; j < 3; j++) {
        const i = B(`${name}_0${j + 1}_${s}`);
        const along = V3().subVectors(bp[B(`${name}_0${j + 2}${j === 2 ? "_leaf" : ""}_${s}`)], bp[i]).normalize();
        const toward = name === "thumb" ? V3().subVectors(middle, bp[i]).normalize() : palmOut;
        const axis = V3().crossVectors(along, toward).normalize().applyQuaternion(bi[i]);
        finger[i] = { side, joint: j, thumb: name === "thumb", axis };
      }
  }
  // The hands of the quarterback the camera sits in (helmet-hold.js): each
  // is turned on its own wrist, and its fingers spread and its thumb opens.
  const held = ["l", "r"].map((s, side) => {
    const hand = bp[B(`hand_${s}`)];
    const across = V3().crossVectors(V3().subVectors(bp[B(`index_01_${s}`)], hand), V3().subVectors(bp[B(`pinky_01_${s}`)], hand)).normalize();
    const palmOut = across.dot(V3().subVectors(bp[B(`thumb_03_${s}`)], hand)) > 0 ? across : across.negate();
    const along = dirB(`hand_${s}`, `middle_01_${s}`);
    const toThumb = V3().subVectors(bp[B(`index_01_${s}`)], bp[B(`pinky_01_${s}`)]).normalize();
    const m = frame(new THREE.Matrix4(), along, palmOut, V3(), V3());
    ["index", "middle", "ring", "pinky"].forEach((name, n) => {
      const i = B(`${name}_01_${s}`);
      const f = dirB(`${name}_01_${s}`, `${name}_02_${s}`);
      finger[i].fan = V3().crossVectors(f, toThumb).normalize().applyQuaternion(bi[i]);
      finger[i].fanBy = [0.2, 0.05, -0.1, -0.26][n];
      for (let j = 0; j < 3; j++) finger[B(`${name}_0${j + 1}_${s}`)].n = n;
    });
    for (const name of ["index", "middle", "ring", "pinky", "thumb"])
      for (let j = 0; j < 3; j++) finger[B(`${name}_0${j + 1}_${s}`)].next = lp[B(`${name}_0${j + 2}${j === 2 ? "_leaf" : ""}_${s}`)];
    const t = B(`thumb_01_${s}`);
    const tf = dirB(`thumb_01_${s}`, `thumb_03_${s}`);
    const open = toThumb.clone().addScaledVector(along, -0.6).addScaledVector(palmOut, 0.5).normalize();
    finger[t].fan = V3().crossVectors(tf, open).normalize().applyQuaternion(bi[t]);
    finger[t].fanBy = 0.7;
    const L = limb[side];
    return { side, inv: new THREE.Quaternion().setFromRotationMatrix(m).invert(), palmOut, wrist: hand.distanceTo(bp[L.iPalm]), fore: bp[B(`lowerarm_${s}`)].distanceTo(hand), iSh: B(`upperarm_${s}`), iEl: B(`lowerarm_${s}`), q: new THREE.Quaternion(), on: null };
  });
  const inArm = H.bones.map((b) => /^(lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name));
  const iPelvis = B("pelvis");
  const iNeck = B("neck_01");
  const iHead = B("Head");
  const iChest = B("spine_03");
  const iElbowL = B("lowerarm_l");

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
  const headLocal = headMid.clone().sub(bp[iHead]).applyQuaternion(bi[iHead]);
  const helmetR = Math.max(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z) * 0.5 * 1.27;

  const group = new THREE.Group();
  const shY = Math.abs(bp[B("upperarm_l")].y);
  const elY = Math.abs(bp[B("lowerarm_l")].y);
  const wrY = Math.abs(bp[B("hand_l")].y);
  const calfZ = bp[B("calf_l")].z;
  const footZ = bp[B("foot_l")].z;
  const isArmBone = H.bones.map((b) => (/^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_l$/.test(b.name) ? 1 : /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_r$/.test(b.name) ? 2 : 0));
  const dressMeta = (m) => {
    const tag = new Uint8Array(m.verts);
    const along = new Float32Array(m.verts);
    for (let n = 0; n < m.verts; n++) {
      const z = m.zone[n];
      const px = m.pos[n * 3];
      const py = m.pos[n * 3 + 1];
      const pz = m.pos[n * 3 + 2];
      const armSide = isArmBone[m.sj[n * 4]];
      if ((z === 3 || z === 7) && armSide) {
        tag[n] = armSide;
        const ay = Math.abs(py);
        along[n] = ay <= elY ? 0.5 * Math.max(0, Math.min(1, (ay - shY) / (elY - shY))) : 0.5 + 0.5 * Math.max(0, Math.min(1, (ay - elY) / (wrY - elY)));
      } else if (z === 1) {
        tag[n] = 3;
        along[n] = Math.max(0, Math.min(1, (calfZ - pz) / (calfZ - footZ)));
      } else if (z === 4) {
        tag[n] = 4;
        along[n] = 1 + Math.max(0, (footZ - pz) / (footZ + 0.01)) * 0.35 + Math.max(0, (px - 0.03) * 1.8);
      } else if (z === 5) {
        tag[n] = py >= 0 ? 5 : 6;
        along[n] = 1.05;
      } else {
        tag[n] = 0;
        along[n] = -1;
      }
    }
    return { tag, along: new THREE.BufferAttribute(along, 1) };
  };
  const nearMeta = dressMeta(model);
  const farMeta = dressMeta(model.far);
  const weldOf = (pos, n) => {
    const map = new Map();
    const groups = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const k = `${Math.round(pos[i * 3] * 1e4)},${Math.round(pos[i * 3 + 1] * 1e4)},${Math.round(pos[i * 3 + 2] * 1e4)}`;
      let g = map.get(k);
      if (g === undefined) {
        g = map.size;
        map.set(k, g);
      }
      groups[i] = g;
    }
    return { groups, count: map.size };
  };
  const nearWeld = weldOf(model.pos, H.verts);
  const farWeld = weldOf(model.far.pos, model.far.verts);
  const ss = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // Smooth rear-seat pelvis/thigh skin weights so deep three-point squats
  // stretch football pants cleanly across the tailbone instead of creasing
  // between adjacent pelvis- and thigh-bound vertices, and lock welded seam
  // pairs to identical skin weights so no seam can ever open under pose flexion.
  const smoothSeatWeights = (m, weld) => {
    const sj = new Uint8Array(m.sj);
    const sw = new Uint8Array(m.sw);
    const pack = (i, map) => {
      const top = [...map.entries()].filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
      while (top.length < 4) top.push([top[0] ? top[0][0] : iPelvis, 0]);
      const sum = top.reduce((s, e) => s + e[1], 0) || 1;
      let rem = 255;
      for (let k = 0; k < 4; k++) {
        sj[i * 4 + k] = top[k][0];
        const b = k === 3 ? rem : Math.round((top[k][1] / sum) * 255);
        sw[i * 4 + k] = Math.max(0, Math.min(255, b));
        rem -= sw[i * 4 + k];
      }
      if (rem !== 0) sw[i * 4] = Math.max(0, Math.min(255, sw[i * 4] + rem));
    };
    const members = Array.from({ length: weld.count }, () => []);
    for (let i = 0; i < m.verts; i++) members[weld.groups[i]].push(i);
    for (let i = 0; i < m.verts; i++) {
      const x = m.pos[i * 3];
      const ay = Math.abs(m.pos[i * 3 + 1]);
      const z = m.pos[i * 3 + 2];
      if (x >= -0.07 || z <= 0.88 || z >= 1.04 || ay >= 0.13) continue;
      const zW = ss(0.88, 0.95, z) * (1 - ss(0.99, 1.04, z));
      const yW = 1 - ss(0.04, 0.13, ay);
      const xW = ss(-0.07, -0.11, x);
      const wantPelvis = 0.92 * zW * yW * xW;
      if (wantPelvis <= 0.01) continue;
      const mix = new Map();
      let curPelvis = 0;
      for (let k = 0; k < 4; k++) {
        const w = sw[i * 4 + k] / 255;
        if (!w) continue;
        const b = sj[i * 4 + k];
        if (b === iPelvis) curPelvis += w;
        else mix.set(b, (mix.get(b) || 0) + w);
      }
      if (wantPelvis <= curPelvis) continue;
      const keep = (1 - wantPelvis) / Math.max(1e-4, 1 - curPelvis);
      for (const [b, w] of mix) mix.set(b, w * keep);
      mix.set(iPelvis, wantPelvis);
      pack(i, mix);
    }
    // Equalize skin weights across welded seam peers so coincident vertices
    // never diverge under any bone rotation.
    for (const grp of members) {
      if (grp.length < 2) continue;
      const i0 = grp[0];
      let differ = false;
      for (let g = 1; g < grp.length && !differ; g++) {
        const j = grp[g];
        for (let k = 0; k < 4; k++) if (sj[i0 * 4 + k] !== sj[j * 4 + k] || sw[i0 * 4 + k] !== sw[j * 4 + k]) differ = true;
      }
      if (!differ) continue;
      const mix = new Map();
      for (const idx of grp) {
        for (let k = 0; k < 4; k++) {
          const w = sw[idx * 4 + k];
          if (w) mix.set(sj[idx * 4 + k], (mix.get(sj[idx * 4 + k]) || 0) + w);
        }
      }
      for (const idx of grp) pack(idx, mix);
    }
    return { sj, sw };
  };
  const nearWeights = smoothSeatWeights(model, nearWeld);
  const farWeights = smoothSeatWeights(model.far, farWeld);
  // What every player's whole body shares: all but where its corners are and
  // how they face (his build) and what color they are (his uniform and dress).
  const base = new THREE.BufferGeometry();
  base.setAttribute("skinIndex", new THREE.BufferAttribute(nearWeights.sj, 4));
  base.setAttribute("skinWeight", new THREE.BufferAttribute(nearWeights.sw, 4, true));
  base.setAttribute("aAlong", nearMeta.along);
  base.setAttribute("aSurf", new THREE.BufferAttribute(surfOf(model), 4));
  shadeBody(opts.materials.body);
  shadeHelmet(opts.materials.helmet);
  if (opts.materials.stripe && opts.materials.stripe !== opts.materials.helmet) shadeHelmet(opts.materials.stripe, true);
  shadeNumbers(opts.numbers.material);
  base.setIndex(new THREE.BufferAttribute(model.index, 1));
  if (store) for (const name in base.attributes) base.setAttribute(name, store.fixed(base.attributes[name]));

  // The number plates' triangles.
  const PU = H.plate.u;
  const PV = H.plate.v;
  const pi = [];
  for (let f = 0; f < 2; f++)
    for (let y = 0; y < PV - 1; y++)
      for (let x = 0; x < PU - 1; x++) {
        const a = f * PU * PV + y * PU + x;
        pi.push(a, a + 1, a + PU, a + 1, a + PU + 1, a + PU);
      }
  // Precompute jersey triangles and bind-space plate extents so each build's
  // chest and back numbers keep an unwarped rectangular shape and constant
  // physical size while hugging the reshaped torso.
  const jerseyTris = [];
  for (let t = 0; t < model.index.length; t += 3) {
    const a = model.index[t];
    const b = model.index[t + 1];
    const c = model.index[t + 2];
    if (model.zone[a] === 2 && model.zone[b] === 2 && model.zone[c] === 2) {
      const dir = Math.sign(model.nor[a * 3] + model.nor[b * 3] + model.nor[c * 3]) || 1;
      jerseyTris.push([a, b, c, dir]);
    }
  }
  let pMinY = Infinity;
  let pMaxY = -Infinity;
  let pMinZ = Infinity;
  let pMaxZ = -Infinity;
  for (let i = 0; i < PU * PV * 2; i++) {
    const py = model.plate.pos[i * 3 + 1];
    const pz = model.plate.pos[i * 3 + 2];
    if (py < pMinY) pMinY = py;
    if (py > pMaxY) pMaxY = py;
    if (pz < pMinZ) pMinZ = pz;
    if (pz > pMaxZ) pMaxZ = pz;
  }
  const plateWide = pMaxY - pMinY;
  const plateTall = pMaxZ - pMinZ;
  const plateZMid = (pMinZ + pMaxZ) * 0.5;

  // Body types. There is one character, so each position's build reshapes
  // the trunk (barrel middles and wider hips on linemen and the jumbo
  // fullback, trim athletic waists on skill players), the thighs and calves,
  // and the shoulder pads (flattening the base mesh's spherical shoulder
  // balloons into slim, sloping pads on QBs/WRs/DBs and broad, flat-deck
  // blocking pads on linemen/LBs/TEs). Recomputed welded normals match the
  // reshaped planes so light reads pad structure instead of smooth spheres.
  const TRUNK = 1;
  const CLAV = 2;
  const UPPERARM = 3;
  const FOREARM = 4;
  const THIGH = 5;
  const CALF = 6;
  const FOOT = 7;
  const partOf = H.bones.map((b) =>
    /^(pelvis|spine_)/.test(b.name) ? TRUNK :
    /^clavicle/.test(b.name) ? CLAV :
    /^upperarm/.test(b.name) ? UPPERARM :
    /^(lowerarm|hand|thumb|index|middle|ring|pinky)/.test(b.name) ? FOREARM :
    /^thigh/.test(b.name) ? THIGH :
    /^calf/.test(b.name) ? CALF :
    /^(foot|ball)_/.test(b.name) ? FOOT : 0
  );
  const shY0 = Math.abs(bp[B("upperarm_l")].y);
  const armSpan = Math.abs(bp[B("lowerarm_l")].y) - shY0 || 0.26;
  const recomputeNormals = (pos, index, weld, srcNor, sj, zone, n) => {
    const acc = new Float32Array(weld.count * 3);
    const groups = weld.groups;
    for (let t = 0; t < index.length; t += 3) {
      const i0 = index[t];
      const i1 = index[t + 1];
      const i2 = index[t + 2];
      const ax = pos[i1 * 3] - pos[i0 * 3];
      const ay = pos[i1 * 3 + 1] - pos[i0 * 3 + 1];
      const az = pos[i1 * 3 + 2] - pos[i0 * 3 + 2];
      const bx = pos[i2 * 3] - pos[i0 * 3];
      const by = pos[i2 * 3 + 1] - pos[i0 * 3 + 1];
      const bz = pos[i2 * 3 + 2] - pos[i0 * 3 + 2];
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      for (const idx of [i0, i1, i2]) {
        const g = groups[idx] * 3;
        acc[g] += nx;
        acc[g + 1] += ny;
        acc[g + 2] += nz;
      }
    }
    const fix = weld.fix;
    if (fix)
      for (let k = 0; k < fix.at.length; k++) {
        const g = fix.at[k];
        const l = Math.sqrt(acc[g] * acc[g] + acc[g + 1] * acc[g + 1] + acc[g + 2] * acc[g + 2]) || 1;
        acc[g] = acc[g] / l + fix.by[k * 3];
        acc[g + 1] = acc[g + 1] / l + fix.by[k * 3 + 1];
        acc[g + 2] = acc[g + 2] / l + fix.by[k * 3 + 2];
      }
    const out = new Int8Array(n * 3);
    for (let i = 0; i < n; i++) {
      if (sj[i * 4] === iHead || (zone && zone[i] === 6)) {
        out[i * 3] = srcNor[i * 3];
        out[i * 3 + 1] = srcNor[i * 3 + 1];
        out[i * 3 + 2] = srcNor[i * 3 + 2];
        continue;
      }
      const g = groups[i] * 3;
      const l = Math.hypot(acc[g], acc[g + 1], acc[g + 2]) || 1;
      out[i * 3] = Math.max(-127, Math.min(127, Math.round((acc[g] / l) * 127)));
      out[i * 3 + 1] = Math.max(-127, Math.min(127, Math.round((acc[g + 1] / l) * 127)));
      out[i * 3 + 2] = Math.max(-127, Math.min(127, Math.round((acc[g + 2] / l) * 127)));
    }
    return out;
  };
  // Cloth over the seat and thighs: the small dents of the bare body under
  // it are smoothed out of its normals. What that turns each normal by is
  // worked out once, on the unshaped body, and given to every build.
  const soften = (weld, m, passes) => {
    const { count, groups } = weld;
    const weight = new Float32Array(count);
    for (let i = 0; i < m.verts; i++) {
      const z = m.pos[i * 3 + 2];
      if (m.zone[i] === 0) weight[groups[i]] = ss(0.52, 0.62, z) * (1 - ss(1.0, 1.07, z));
      else if (m.zone[i] === 2) weight[groups[i]] = 0.6 * ss(1.12, 1.18, z) * (1 - ss(1.4, 1.5, z));
    }
    const unit = (v, o) => {
      const l = Math.sqrt(v[o] * v[o] + v[o + 1] * v[o + 1] + v[o + 2] * v[o + 2]) || 1;
      v[o] /= l;
      v[o + 1] /= l;
      v[o + 2] /= l;
    };
    const raw = new Float32Array(count * 3);
    const edges = [];
    const P = m.pos;
    for (let t = 0; t < m.index.length; t += 3) {
      const i0 = m.index[t] * 3;
      const i1 = m.index[t + 1] * 3;
      const i2 = m.index[t + 2] * 3;
      const ax = P[i1] - P[i0], ay = P[i1 + 1] - P[i0 + 1], az = P[i1 + 2] - P[i0 + 2];
      const bx = P[i2] - P[i0], by = P[i2 + 1] - P[i0 + 1], bz = P[i2 + 2] - P[i0 + 2];
      for (let c = 0; c < 3; c++) {
        const g = groups[m.index[t + c]];
        const h = groups[m.index[t + ((c + 1) % 3)]];
        raw[g * 3] += ay * bz - az * by;
        raw[g * 3 + 1] += az * bx - ax * bz;
        raw[g * 3 + 2] += ax * by - ay * bx;
        if (weight[g]) edges.push(g * 3, h * 3);
      }
    }
    for (let g = 0; g < count; g++) unit(raw, g * 3);
    const acc = raw.slice();
    const sum = new Float32Array(acc.length);
    for (let pass = 0; pass < passes; pass++) {
      sum.set(acc);
      for (let e = 0; e < edges.length; e += 2) {
        const g = edges[e];
        const h = edges[e + 1];
        sum[g] += acc[h];
        sum[g + 1] += acc[h + 1];
        sum[g + 2] += acc[h + 2];
      }
      for (let g = 0; g < count; g++) {
        const w = weight[g];
        if (!w) continue;
        const o = g * 3;
        unit(sum, o);
        for (let c = o; c < o + 3; c++) acc[c] += (sum[c] - acc[c]) * w;
      }
    }
    const at = [];
    const by = [];
    for (let g = 0; g < count; g++) {
      if (!weight[g]) continue;
      unit(acc, g * 3);
      at.push(g * 3);
      for (let c = g * 3; c < g * 3 + 3; c++) by.push(acc[c] - raw[c]);
    }
    weld.fix = { at: Int32Array.from(at), by: Float32Array.from(by) };
  };
  soften(nearWeld, model, 6);
  soften(farWeld, model.far, 2);
  const projectPlates = (bodyArr, bodyNor, hScale, fallbackPos) => {
    const count = PU * PV * 2;
    const pos = new Float32Array(count * 3);
    const nor = new Int8Array(count * 3);
    const sj = new Uint16Array(count * 4);
    const sw = new Uint8Array(count * 4);
    const h = hScale || 1;
    const halfW = (plateWide * 0.5) / h;
    const halfH = (plateTall * 0.5) / h;
    // Filter jersey triangles to the torso region overlapping the number plate.
    const front = [];
    const back = [];
    for (let t = 0; t < jerseyTris.length; t++) {
      const [a, b, c, dir] = jerseyTris[t];
      const ay = bodyArr[a * 3 + 1], by = bodyArr[b * 3 + 1], cy = bodyArr[c * 3 + 1];
      if (Math.max(ay, by, cy) < -halfW - 0.02 || Math.min(ay, by, cy) > halfW + 0.02) continue;
      const az = bodyArr[a * 3 + 2], bz = bodyArr[b * 3 + 2], cz = bodyArr[c * 3 + 2];
      if (Math.max(az, bz, cz) < plateZMid - halfH - 0.02 || Math.min(az, bz, cz) > plateZMid + halfH + 0.02) continue;
      (dir > 0 ? front : back).push([a, b, c]);
    }
    const mixW = new Map();
    let idx = 0;
    for (const dir of [1, -1]) {
      const tris = dir > 0 ? front : back;
      for (let rv = 0; rv < PV; rv++) {
        const z = plateZMid + ((rv / (PV - 1)) * 2 - 1) * halfH;
        for (let ru = 0; ru < PU; ru++) {
          const y = ((ru / (PU - 1)) * 2 - 1) * halfW * dir;
          let bestX = -Infinity;
          let bestTri = null;
          let bwa = 0, bwb = 0, bwc = 0;
          for (let t = 0; t < tris.length; t++) {
            const [a, b, c] = tris[t];
            const ay = bodyArr[a * 3 + 1], az = bodyArr[a * 3 + 2];
            const by = bodyArr[b * 3 + 1], bz = bodyArr[b * 3 + 2];
            const cy = bodyArr[c * 3 + 1], cz = bodyArr[c * 3 + 2];
            const den = (by - ay) * (cz - az) - (cy - ay) * (bz - az);
            if (Math.abs(den) < 1e-12) continue;
            const wb = ((y - ay) * (cz - az) - (cy - ay) * (z - az)) / den;
            if (wb < -1e-5) continue;
            const wc = ((by - ay) * (z - az) - (y - ay) * (bz - az)) / den;
            if (wc < -1e-5) continue;
            const wa = 1 - wb - wc;
            if (wa < -1e-5) continue;
            const x = bodyArr[a * 3] * wa + bodyArr[b * 3] * wb + bodyArr[c * 3] * wc;
            if (x * dir > bestX) {
              bestX = x * dir;
              bestTri = [a, b, c];
              bwa = wa;
              bwb = wb;
              bwc = wc;
            }
          }
          if (bestTri) {
            const [a, b, c] = bestTri;
            const nx = bodyNor[a * 3] * bwa + bodyNor[b * 3] * bwb + bodyNor[c * 3] * bwc;
            const ny = bodyNor[a * 3 + 1] * bwa + bodyNor[b * 3 + 1] * bwb + bodyNor[c * 3 + 1] * bwc;
            const nz = bodyNor[a * 3 + 2] * bwa + bodyNor[b * 3 + 2] * bwb + bodyNor[c * 3 + 2] * bwc;
            const nl = Math.hypot(nx, ny, nz) || 1;
            const ux = nx / nl;
            const uy = ny / nl;
            const uz = nz / nl;
            const off = Math.min(0.014, 0.008 / Math.max(0.55, Math.abs(ux)));
            pos[idx * 3] = bestX * dir + dir * off;
            pos[idx * 3 + 1] = y;
            pos[idx * 3 + 2] = z;
            nor[idx * 3] = Math.max(-127, Math.min(127, Math.round(ux * 127)));
            nor[idx * 3 + 1] = Math.max(-127, Math.min(127, Math.round(uy * 127)));
            nor[idx * 3 + 2] = Math.max(-127, Math.min(127, Math.round(uz * 127)));
            mixW.clear();
            const ws = [bwa, bwb, bwc];
            for (let k = 0; k < 3; k++) {
              const vi = bestTri[k];
              const wk = ws[k];
              for (let m = 0; m < 4; m++) {
                const j = model.sj[vi * 4 + m];
                if (partOf[j] !== TRUNK) continue;
                const wv = (model.sw[vi * 4 + m] / 255) * wk;
                if (wv > 0) mixW.set(j, (mixW.get(j) || 0) + wv);
              }
            }
            if (mixW.size > 0) {
              const top = [...mixW].sort((p, q) => q[1] - p[1]).slice(0, 4);
              while (top.length < 4) top.push([top[0][0], 0]);
              const sum = top.reduce((s, e) => s + e[1], 0) || 1;
              let rem = 255;
              for (let m = 0; m < 4; m++) {
                sj[idx * 4 + m] = top[m][0];
                const byte = m === 3 ? rem : Math.round((top[m][1] / sum) * 255);
                sw[idx * 4 + m] = Math.max(0, Math.min(255, byte));
                rem -= sw[idx * 4 + m];
              }
              if (rem !== 0) sw[idx * 4] = Math.max(0, Math.min(255, sw[idx * 4] + rem));
            } else {
              for (let m = 0; m < 4; m++) {
                sj[idx * 4 + m] = model.plate.sj[idx * 4 + m];
                sw[idx * 4 + m] = model.plate.sw[idx * 4 + m];
              }
            }
          } else {
            pos[idx * 3] = fallbackPos[idx * 3];
            pos[idx * 3 + 1] = y;
            pos[idx * 3 + 2] = z;
            for (let m = 0; m < 3; m++) nor[idx * 3 + m] = model.plate.nor[idx * 3 + m];
            for (let m = 0; m < 4; m++) {
              sj[idx * 4 + m] = model.plate.sj[idx * 4 + m];
              sw[idx * 4 + m] = model.plate.sw[idx * 4 + m];
            }
          }
          idx++;
        }
      }
    }
    return { pos, nor, sj, sw };
  };
  // Precompute smooth crew-neck collar Z targets for vertices on the zone-2/3
  // collar seam so jersey necklines read cleanly without triangle sawtooths.
  const collarTarget = (m) => {
    const out = new Float32Array(m.verts);
    const z3pos = new Map();
    for (let i = 0; i < m.verts; i++) {
      if (m.zone[i] !== 3 || m.pos[i * 3 + 2] < 1.48) continue;
      const k = `${Math.round(m.pos[i * 3] * 1e4)},${Math.round(m.pos[i * 3 + 1] * 1e4)},${Math.round(m.pos[i * 3 + 2] * 1e4)}`;
      if (!z3pos.has(k)) z3pos.set(k, []);
      z3pos.get(k).push(i);
    }
    for (let i = 0; i < m.verts; i++) {
      if (m.zone[i] !== 2 || m.pos[i * 3 + 2] < 1.48) continue;
      const k = `${Math.round(m.pos[i * 3] * 1e4)},${Math.round(m.pos[i * 3 + 1] * 1e4)},${Math.round(m.pos[i * 3 + 2] * 1e4)}`;
      const peers = z3pos.get(k);
      if (!peers) continue;
      const px = m.pos[i * 3];
      const py = m.pos[i * 3 + 1];
      const ang = Math.atan2(py, px + 0.045);
      // Smooth athletic crew-neck curve: gently dipped at the throat, level across
      // traps and nape, keeping both zone 2 and zone 3 watertight at the seam.
      const smoothZ = 1.632 - 0.038 * Math.cos(ang);
      out[i] = smoothZ;
      for (const j of peers) out[j] = smoothZ;
    }
    return out;
  };
  const nearCollar = collarTarget(model);
  const farCollar = collarTarget(model.far);

  // Each build, once: where the corners of both bodies are, how they face,
  // and the plates laid on the chest and back. That is several milliseconds
  // of work, so it is left in steps (sh.left) for prepare() to spread out;
  // wholeShape() does whatever is left of them.
  const shapes = new Map();
  const wholeShape = (b) => {
    const sh = shapeOf(b);
    while (sh.left.length) sh.left.shift()();
    return sh;
  };
  function shapeOf(b) {
    const belly = b.belly ?? Math.max(0, (b.d - 1.05) * 2.2);
    const thigh = b.thigh ?? b.limb;
    const pad = b.pad ?? Math.max(0.18, Math.min(1.0, 0.25 + (b.w - 0.9) * 2.0));
    const hScale = b.h ?? 1;
    const key = `${b.w}:${b.d}:${b.limb}:${belly}:${thigh}:${pad}:${hScale}`;
    let sh = shapes.get(key);
    if (sh) return sh;
    // (A long session meets many teams: builds nobody is wearing go.)
    if (shapes.size >= cap * 3) {
      const worn = new Set(places.map((pl) => pl.shape));
      for (const [k, old] of shapes) if (!worn.has(k)) {
        shapes.delete(k);
        if (store) [old.body, old.bodyNor].forEach(store.drop);
      }
    }
    const wide = 1 + (b.w - 1) * 0.65;
    const deep = 1 + (b.d - 1) * 0.55;
    const armThick = 1 + (b.limb - 1) * 0.72;
    const thighScale = 1 + (thigh - 1) * 0.78;
    const calfBase = 0.5 * b.limb + 0.5 * thigh;
    // Flat-deck pad top height: slim pads sit lower and slope naturally;
    // broad blocking pads form a crisp horizontal shelf rather than a dome.
    const deckZ = 1.576 + 0.024 * pad;
    const shYScale = wide + (pad - 0.6) * 0.2;
    const outSh = 0.145 * (shYScale - 1);
    const bend = (src, sj, sw, n, plateCount = 0, zones = null, collar = null) => {
      const out = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        let x = src[i * 3];
        let y = src[i * 3 + 1];
        let z = collar && collar[i] > 0 ? collar[i] : src[i * 3 + 2];
        // Round sculpted bare toes into a smooth football cleat toebox.
        if (zones && zones[i] === 4 && x > 0.05 && z < 0.078) {
          const footCy = y >= 0 ? 0.136 : -0.136;
          const dy = (y - footCy) / 0.058;
          const toeBlend = ss(0.05, 0.088, x);
          const capX = 0.05 + 0.082 * Math.sqrt(Math.max(0.02, 1 - Math.min(0.96, dy * dy)));
          if (x < capX) x += (capX - x) * toeBlend * 0.85;
          else x = capX + (x - capX) * (1 - toeBlend * 0.55);
          if (z > 0.008 && z < 0.048) z = z + (0.028 - z) * toeBlend * 0.35;
        }
        const ay = Math.abs(y);
        const sy = Math.sign(y);
        // Waist bell curve fills out the pinched superhero waist into a
        // barrel middle on linemen and the jumbo fullback.
        const wt = Math.max(0, Math.min(1, (z - 0.94) / 0.52));
        const waist = Math.sin(wt * Math.PI) ** 1.3;
        const ht = Math.max(0, Math.min(1, (z - 0.88) / 0.30));
        const hip = Math.sin(ht * Math.PI) ** 1.3;
        const upper = ss(1.30, 1.50, z);
        const yScale = wide * (1 + belly * (0.46 * waist + 0.05 * hip)) + (pad - 0.6) * 0.2 * upper;
        const outTrunk = sy * Math.min(ay, 0.145) * (yScale - 1);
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
            const xc = -0.025;
            // Expand front belly and mid-back into a solid barrel; keep the
            // lower-glute projection restrained so pants read as padded
            // football trousers rather than bulbous superhero glutes.
            const aboveGlute = ss(1.08, 1.24, z);
            const rearScale = 0.14 + 0.28 * aboveGlute;
            const bellyX = belly * (x > xc ? 0.58 : rearScale) * waist + belly * (x > xc ? 0.18 : 0.02) * hip;
            const padX = upper * (pad < 0.6 ? -(0.6 - pad) * 0.38 : (pad - 0.6) * 0.06);
            let tx = xc + (x - xc) * deep * (1 + bellyX) * (1 + padX);
            let ty = y + outTrunk;
            let tz = z;
            // Sculpt the upper chest / back pad yoke so it reads as a flat
            // pad plane rather than a puffed balloon.
            if (z > 1.46 && ay > 0.05) {
              const top = ss(1.46, 1.60, z) * ss(0.05, 0.12, ay);
              const wantZ = pad < 0.45 ? 1.505 + (z - 1.505) * (0.48 + 0.5 * pad) - ay * (0.45 - pad) * 0.17 : z > deckZ ? deckZ + (z - deckZ) * 0.16 : z + Math.max(0, deckZ - z) * 0.16 * ss(0.14, 0.24, ay);
              tz = z + (wantZ - z) * top;
              const sqX = 0.72 + 0.22 * pad;
              tx = xc + (tx - xc) * (1 + (sqX - 1) * top * 0.55);
            }
            nx += w * tx;
            ny += w * ty;
            nz += w * tz;
          } else if (part === CLAV) {
            // Clavicle / pad arch: flatten the tall spherical dome and set
            // pad thickness by position.
            const xc = -0.035;
            const top = ss(1.46, 1.59, z) * ss(0.05, 0.11, ay);
            const padXScale = (0.62 + 0.34 * pad) * (0.86 + 0.14 * deep);
            const tx = xc + (x - xc) * padXScale;
            const ty = y + outTrunk - sy * Math.max(0, 0.55 - pad) * 0.018 * ss(0.1, 0.26, ay);
            const wantZ = pad < 0.45 ? 1.505 + (z - 1.505) * (0.48 + 0.46 * pad) - ay * (0.45 - pad) * 0.18 : z > deckZ ? deckZ + (z - deckZ) * 0.15 : z + Math.max(0, deckZ - z) * 0.2 * ss(0.14, 0.25, ay);
            const tz = z + (wantZ - z) * top;
            nx += w * tx;
            ny += w * ty;
            nz += w * tz;
          } else if (part === UPPERARM) {
            // Deltoid pad cap near the shoulder (along < 0.50) forms a flat,
            // beveled pad cap that tapers crisply into the bicep below the
            // sleeve cuff instead of reading like a smooth balloon.
            const along = Math.max(0, (ay - shY0) / armSpan);
            const inPad = 1 - ss(0.15, 0.48, along);
            const capX = 0.58 + 0.34 * pad;
            const capZTop = 0.42 + 0.36 * pad;
            const capZBot = 0.82 + 0.16 * pad;
            const sx = armThick * (1 - inPad) + capX * inPad;
            const sz = z > a.z ? armThick * (1 - inPad) + capZTop * inPad : armThick * (1 - inPad) + capZBot * inPad;
            const tx = a.x + (x - a.x) * sx;
            const dz = (z - a.z) * sz;
            let tz = a.z + dz;
            if (inPad > 0.01 && tz > deckZ) tz -= (tz - deckZ) * 0.82 * inPad;
            if (inPad > 0.01 && pad < 0.45 && z > a.z) tz -= (0.45 - pad) * 0.044 * inPad * ss(0.0, 0.09, z - a.z);
            const ty = y + sy * outSh - sy * (0.55 - pad) * 0.024 * inPad;
            nx += w * tx;
            ny += w * ty;
            nz += w * tz;
          } else if (part === FOREARM) {
            nx += w * (a.x + (x - a.x) * armThick);
            ny += w * (y + sy * outSh);
            nz += w * (a.z + (z - a.z) * armThick);
          } else if (part === THIGH) {
            // Athletic quads on linemen, jumbo FB, and RBs without pear-shaped
            // hip flare or bulbous glute projection. Ramp hipOut smoothly
            // through y = 0 so mirrored midline vertices never split.
            const upT = ss(0.58, 0.98, z);
            const hipOut = Math.max(-1, Math.min(1, y / 0.04)) * 0.010 * belly * upT;
            const rearGlute = x < a.x ? ss(0.82, 1.02, z) : 0;
            const sX = 1 + (thigh - 1) * (0.64 - 0.36 * rearGlute) + belly * 0.03 * upT * (1 - rearGlute);
            const sY = thighScale * (1 + belly * 0.04 * upT);
            nx += w * (a.x + (x - a.x) * sX);
            ny += w * (a.y + (y - a.y) * sY + hipOut);
            nz += w * z;
          } else if (part === CALF) {
            // Sturdy athletic lower calves and taped ankles proportional to heavy thighs.
            const upperCalf = ss(0.16, 0.50, z);
            const anklePad = (1 - ss(0.10, 0.40, z)) * (0.28 + 0.50 * Math.max(0, calfBase - 0.94));
            const sC = 1 + (calfBase - 1) * (0.58 + 0.16 * upperCalf) + anklePad;
            nx += w * (a.x + (x - a.x) * sC);
            ny += w * (a.y + (y - a.y) * sC);
            nz += w * z;
          } else if (part === FOOT) {
            // Match the thickened ankle collar cleanly into a grounded cleat
            // without stretching shoe length.
            const collar = ss(0.035, 0.115, z);
            const footW = 1 + (calfBase - 1) * (0.36 + 0.24 * collar) + (0.17 + 0.34 * Math.max(0, calfBase - 0.94)) * collar;
            const footX = x < a.x ? footW : 1 + (calfBase - 1) * 0.16;
            nx += w * (a.x + (x - a.x) * footX);
            ny += w * (a.y + (y - a.y) * footW);
            nz += w * z;
          } else {
            nx += w * x;
            ny += w * y;
            nz += w * z;
          }
        }
        // Sculpt the rear seat across ALL body zones (pants, belt, lower jersey)
        // continuously so welded waistband seam peers move together with zero
        // gap: trim bulbous twin glute domes and bridge only the rear-facing
        // intergluteal cleft without pulling the lower crotch backward into a fin.
        if (plateCount === 0 && nz > 0.82 && nz < 1.18 && nx < -0.05) {
          const seatZ = ss(0.82, 0.92, nz) * (1 - ss(1.075, 1.18, nz));
          if (seatZ > 0) {
            const halfW = 0.165 * wide * (1 + belly * 0.22);
            const uY = Math.min(1, Math.abs(ny) / Math.max(0.11, halfW));
            const seatRear = -(0.112 + 0.015 * deep + 0.014 * belly);
            const bridgeX = seatRear * (1 - 0.24 * Math.pow(uY, 2.6));
            if (nx < bridgeX) nx = bridgeX + (nx - bridgeX) * (1 - 0.88 * seatZ);
            const cleftMask = (1 - ss(0.02, 0.115 * wide, Math.abs(ny))) * ss(-0.05, -0.095, nx);
            if (nx > bridgeX && cleftMask > 0) nx += (bridgeX - nx) * 0.94 * seatZ * cleftMask;
          }
        }
        // The ribs drawn in under the pads, so the pads stand off the
        // torso as a shell does. (Less on a heavy middle.)
        if (plateCount === 0 && z > 1.2 && z < 1.46 && ay < 0.3) {
          const tuck = ss(1.2, 1.3, z) * (1 - ss(1.36, 1.45, z)) * ss(0.1, 0.17, ay) * (1 - ss(0.24, 0.3, ay));
          ny -= sy * 0.016 * tuck * (1 - Math.min(0.6, belly));
        }
        // Keep chest/back number plates proud of reshaped barrel/slim jerseys.
        if (plateCount > 0) {
          const front = i < plateCount;
          nx += (front ? 1 : -1) * (0.008 + 0.006 * belly);
        }
        out[i * 3] = nx;
        out[i * 3 + 1] = ny;
        out[i * 3 + 2] = nz;
      }
      return out;
    };
    sh = { key, body: null, bodyNor: null, far: null, farNor: null, plate: null, left: null };
    const put = (arr, itemSize, normalized) => new THREE.BufferAttribute(arr, itemSize, normalized);
    sh.left = [
      () => (sh.body = put(bend(model.pos, nearWeights.sj, nearWeights.sw, H.verts, 0, model.zone, nearCollar), 3)),
      () => (sh.bodyNor = put(recomputeNormals(sh.body.array, model.index, nearWeld, model.nor, nearWeights.sj, model.zone, H.verts), 3, true)),
      () => (sh.plate = projectPlates(sh.body.array, sh.bodyNor.array, hScale, bend(model.plate.pos, model.plate.sj, model.plate.sw, PU * PV * 2, PU * PV))),
      () => {
        sh.far = bend(model.far.pos, farWeights.sj, farWeights.sw, model.far.verts, 0, model.far.zone, farCollar);
        sh.farNor = recomputeNormals(sh.far, model.far.index, farWeld, model.far.nor, farWeights.sj, model.far.zone, model.far.verts);
        if (store) [sh.body, sh.bodyNor] = [store.fixed(sh.body), store.fixed(sh.bodyNor)];
      },
    ];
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
  const stripe = inst(helmetStripe(), opts.materials.stripe || opts.materials.helmet);
  const chinstrap = inst(helmetChinstrap(), opts.materials.cloth || opts.materials.stripe || opts.materials.helmet);
  // (weight-uploads.js: fewer uploads a frame.)
  const fewer = opts.fewer || null;
  const gearLayer = createGearLayer({ cap, shadows: !!opts.shadows, materials: opts.materials, keptColors: !!fewer });
  group.add(gearLayer.group);
  // (Whether instances have colors of their own is part of their program.
  // Given them now, a part first worn in the middle of a play doesn't stop
  // it to compile.)
  for (const m of Object.values(gearLayer.parts)) m.setColorAt(0, new THREE.Color("#ffffff"));
  const sendColors = fewer ? fewer.instances([shell, stripe, chinstrap, ...Object.values(gearLayer.parts)], [shell, stripe, chinstrap]) : null;
  // Seen only by the lights: the helmet of the player the camera sits in,
  // who is drawn without his head, and everyone's bodies (below).
  const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  let headShadow = null;
  if (opts.shadows) {
    headShadow = new THREE.Mesh(helmetShell(), unseen);
    headShadow.layers.set(SHADOW_LAYER);
    headShadow.castShadow = true;
    headShadow.visible = false;
    headShadow.frustumCulled = false;
    headShadow.matrixAutoUpdate = false;
    group.add(headShadow);
  }

  // Everyone's far copy is one mesh, everyone's numbers another, and what
  // throws their shadows a third (the far copies again: the same corners
  // under another list of who is in it). Each player has a place in them:
  // his run of corners, on his run of bones. So the twenty-two are drawn in
  // a call or two where they took one each.
  const FAR_V = model.far.verts;
  const FAR_I = model.far.tris * 3;
  const PLATE_V = PU * PV * 2;
  const PLATE_I = pi.length;
  // With `fewer`, whole bodies read the same sheet, and one more run holds
  // the bones of the body whose trunk is tucked away.
  const bones = new BoneSheet((fewer ? cap + 1 : cap) * nb);
  const shared = fewer ? fewer.bones(opts.materials.body, bones) : null;
  const spare = shared ? bones.boneMatrices.subarray(cap * nb * 16, (cap + 1) * nb * 16) : null;
  const each = (src) => {
    const out = new src.constructor(src.length * cap);
    for (let n = 0; n < cap; n++) out.set(src, n * src.length);
    return out;
  };
  const eachIndex = (index, verts) => {
    const out = new (verts * cap > 65535 ? Uint32Array : Uint16Array)(index.length * cap);
    for (let n = 0; n < cap; n++) for (let i = 0; i < index.length; i++) out[n * index.length + i] = index[i] + n * verts;
    return new THREE.BufferAttribute(out, 1);
  };
  const onBones = (out, n, sj) => {
    for (let i = 0; i < sj.length; i++) out[n * sj.length + i] = sj[i] + n * nb;
  };
  const eachBones = (sj) => {
    const out = new Uint16Array(sj.length * cap);
    for (let n = 0; n < cap; n++) onBones(out, n, sj);
    return new THREE.BufferAttribute(out, 4);
  };
  const crowd = (attributes, index, material) => {
    const geo = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(attributes)) geo.setAttribute(name, a);
    geo.setIndex(index);
    // (A list of one material: three.js then draws the geometry's groups,
    // which say whose places are in the picture.)
    const mesh = new THREE.SkinnedMesh(geo, [material]);
    mesh.bind(bones, new THREE.Matrix4());
    still(mesh);
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };
  const farIndex = eachIndex(model.far.index, FAR_V);
  const farAttrs = {
    position: new THREE.BufferAttribute(new Float32Array(cap * FAR_V * 3), 3),
    normal: new THREE.BufferAttribute(new Int8Array(cap * FAR_V * 3), 3, true),
    skinIndex: eachBones(farWeights.sj),
    skinWeight: new THREE.BufferAttribute(each(farWeights.sw), 4, true),
    aAlong: new THREE.BufferAttribute(each(farMeta.along.array), 1),
    color: new THREE.BufferAttribute(new Float32Array(cap * FAR_V * 3), 3),
    aBand: new THREE.BufferAttribute(new Float32Array(cap * FAR_V * 2), 2),
    aBandCol: new THREE.BufferAttribute(new Float32Array(cap * FAR_V * 3), 3),
    aSurf: new THREE.BufferAttribute(each(surfOf(model.far)), 4),
    aTrim: new THREE.BufferAttribute(new Float32Array(cap * FAR_V * 3), 3),
  };
  // With `store`, each attribute becomes a buffer of its own; `fixed` names
  // those never written again.
  const toStore = (attrs, verts, runs, fixed) => {
    if (!store) return;
    for (const [name, a] of Object.entries(attrs)) {
      const pack = name === "color" || name === "aBandCol" || name === "aTrim";
      attrs[name] = fixed.includes(name) ? store.fixed(a) : store.runs(name, a.array.constructor, a.itemSize, verts, runs, { normalized: a.normalized, pack });
    }
  };
  toStore(farAttrs, FAR_V, cap, ["skinIndex", "skinWeight", "aAlong", "aSurf"]);
  const farBodies = crowd(farAttrs, farIndex, opts.materials.body);
  farBodies.name = "far bodies";
  farBodies.receiveShadow = !!opts.shadows;
  let shades = null;
  if (opts.shadows) {
    shades = crowd({ position: farAttrs.position, skinIndex: farAttrs.skinIndex, skinWeight: farAttrs.skinWeight }, farIndex, unseen);
    shades.name = "body shadows";
    shades.layers.set(SHADOW_LAYER);
    shades.castShadow = true;
  }
  const plateAttrs = {
    position: new THREE.BufferAttribute(new Float32Array(cap * PLATE_V * 3), 3),
    normal: new THREE.BufferAttribute(new Int8Array(cap * PLATE_V * 3), 3, true),
    skinIndex: eachBones(model.plate.sj),
    skinWeight: new THREE.BufferAttribute(each(model.plate.sw), 4, true),
    uv: new THREE.BufferAttribute(new Float32Array(cap * PLATE_V * 2), 2),
  };
  const numbers = crowd(plateAttrs, eachIndex(pi, PLATE_V), opts.numbers.material);
  numbers.name = "numbers";

  // Whose places a mesh draws: runs of neighbors, each one call.
  const drawRuns = (mesh, on, was, per) => {
    let same = true;
    for (let n = 0; n < cap && same; n++) same = on[n] === was[n];
    if (same) return;
    was.set(on);
    const geo = mesh.geometry;
    geo.clearGroups();
    for (let n = 0; n < cap; n++) {
      if (!on[n]) continue;
      const from = n;
      while (n + 1 < cap && on[n + 1]) n++;
      geo.addGroup(from * per, (n + 1 - from) * per, 0);
    }
    mesh.visible = geo.groups.length > 0;
  };
  const show = { far: new Uint8Array(cap), shade: new Uint8Array(cap), number: new Uint8Array(cap) };
  const shown = { far: new Uint8Array(cap), shade: new Uint8Array(cap), number: new Uint8Array(cap) };

  // Uploads one player's part of an attribute everyone shares.
  const touch = (a, n) => {
    if (a.isGLBufferAttribute) return store.send(a, n);
    const per = a.array.length / cap;
    a.addUpdateRange(n * per, per);
    a.needsUpdate = true;
  };

  // The places. A player keeps his while he is on the field, whoever else
  // comes and goes from the list, so nobody is dressed again mid-play.
  // look: what he is wearing there; dressed: how many times that has changed.
  const places = Array.from({ length: cap }, (_, n) => ({ n, id: undefined, at: 0, look: {}, gear: null, shape: "", dressed: 0, near: null, bones: bones.boneMatrices.subarray(n * nb * 16, (n + 1) * nb * 16) }));
  const placeOf = new Map();
  let seating = 0;
  function seat(list) {
    seating++;
    let fresh = false;
    for (const it of list) {
      const pl = placeOf.get(it.p.id);
      if (pl) pl.at = seating;
      else fresh = true;
    }
    if (!fresh) return;
    for (const it of list) {
      if (placeOf.has(it.p.id)) continue;
      // The one empty the longest. (With more in the list than places, the
      // last of them aren't drawn: opts.capacity is everyone there can be.)
      let pl = null;
      for (const c of places) if (c.at !== seating && (!pl || c.at < pl.at)) pl = c;
      if (!pl) return;
      placeOf.delete(pl.id);
      pl.id = it.p.id;
      pl.at = seating;
      placeOf.set(pl.id, pl);
    }
  }

  // A player's whole body, on bones of his own. It is made the first time he
  // is large enough on the screen to need it, or before that by prepare().
  function nearBody(pl) {
    const geo = new THREE.BufferGeometry();
    for (const name of ["skinIndex", "skinWeight", "aAlong", "aSurf"]) geo.setAttribute(name, base.attributes[name]);
    geo.setIndex(base.index);
    const own = (name, n) => (store ? store.runs(name, Float32Array, n, H.verts, 1, { pack: n === 3 }) : new THREE.BufferAttribute(new Float32Array(H.verts * n), n));
    const color = own("color", 3);
    const band = own("aBand", 2);
    const bandCol = own("aBandCol", 3);
    geo.setAttribute("color", color);
    geo.setAttribute("aBand", band);
    geo.setAttribute("aBandCol", bandCol);
    const trim = own("aTrim", 3);
    geo.setAttribute("aTrim", trim);
    const mesh = new THREE.SkinnedMesh(geo, opts.materials.body);
    mesh.name = "whole body";
    mesh.receiveShadow = farBodies.receiveShadow;
    if (shared) shared.bind(mesh, pl.n * nb);
    else mesh.bind(new BoneSheet(nb), new THREE.Matrix4());
    still(mesh);
    mesh.visible = false;
    group.add(mesh);
    return (pl.near = { mesh, color, band, bandCol, trim, dressed: -1 });
  }

  const tmpC = new THREE.Color();
  const rgbOf = (hex) => {
    tmpC.set(hex);
    return [tmpC.r, tmpC.g, tmpC.b];
  };
  const armBandFor = (style) => {
    if (style === "elbow") return [0.38, 0.64];
    if (style === "three_quarter") return [0.22, 0.72];
    if (style === "bicep") return [0.29, 0.37];
    return [10, 9];
  };
  // His uniform and per-player dress on one of his bodies: the colors of its
  // corners, written from corner `at` on.
  function wear(it, m, meta, arr, bArr, bcArr, at) {
    const u = it.uni;
    const dr = it.dress || (it.dress = dressOf(it.p, u, { cold: it.cold }));
    const trim = u.trim || u.jersey;
    const pal = [u.pants, u.socks, u.jersey, dr.skin, dr.cleat, dr.skin, "#1c120c", "#e6e3da", trim, trim].map(rgbOf);
    const slvC = rgbOf(dr.sleeveColor);
    const glvL = dr.gloveL ? rgbOf(dr.gloveL) : pal[3];
    const glvR = dr.gloveR ? rgbOf(dr.gloveR) : pal[3];
    const tapeL = dr.tapeL ? rgbOf(dr.tapeL) : pal[3];
    const tapeR = dr.tapeR ? rgbOf(dr.tapeR) : pal[3];
    const bandL = armBandFor(dr.sleeveL);
    const bandR = armBandFor(dr.sleeveR);
    // Single consistent leg band across sock+shoe so ankle triangles never
    // straddle two different band colors.
    const whiteSock = rgbOf("#f2f1ec");
    const spatC = rgbOf(dr.spatColor);
    let legBand = [10, 9];
    let legCol = whiteSock;
    if (dr.twoToneSock && dr.spat) {
      legBand = [dr.sockSplit, 1.15];
      legCol = whiteSock;
    } else if (dr.twoToneSock) {
      legBand = [dr.sockSplit, 0.975];
      legCol = whiteSock;
    } else if (dr.spat) {
      legBand = [0.84, 1.15];
      legCol = spatC;
    }

    const tag = meta.tag;
    for (let n = 0; n < m.verts; n++) {
      const z = m.zone[n];
      const t = tag[n];
      let c = pal[z];
      let blo = 10;
      let bhi = 9;
      let bc = c;
      if (t === 1) {
        if (z === 7) c = tapeL;
        else if (dr.sleeveL === "full") c = slvC;
        blo = bandL[0];
        bhi = bandL[1];
        bc = slvC;
      } else if (t === 2) {
        if (z === 7) c = tapeR;
        else if (dr.sleeveR === "full") c = slvC;
        blo = bandR[0];
        bhi = bandR[1];
        bc = slvC;
      } else if (t === 3 || t === 4) {
        blo = legBand[0];
        bhi = legBand[1];
        bc = legCol;
      } else if (t === 5) {
        c = glvL;
        blo = bandL[0];
        bhi = bandL[1];
        bc = slvC;
      } else if (t === 6) {
        c = glvR;
        blo = bandR[0];
        bhi = bandR[1];
        bc = slvC;
      }
      let lit = m.shade[n] / 255;
      // Lift the base mesh's baked intergluteal-cleft AO on rear pants so the
      // flattened football-pants seat shades uniformly without a vertical seam.
      if (z === 0) {
        const px = m.pos[n * 3];
        const py = Math.abs(m.pos[n * 3 + 1]);
        const pz = m.pos[n * 3 + 2];
        if (px < -0.025 && pz > 0.76 && pz < 1.105 && py < 0.125) {
          const lift = ss(0.76, 0.86, pz) * (1 - ss(1.07, 1.105, pz)) * (1 - ss(0.04, 0.125, py));
          lit += (Math.max(lit, 0.97) - lit) * lift;
        }
      }
      const o = at + n;
      arr[o * 3] = c[0] * lit;
      arr[o * 3 + 1] = c[1] * lit;
      arr[o * 3 + 2] = c[2] * lit;
      bArr[o * 2] = blo;
      bArr[o * 2 + 1] = bhi;
      bcArr[o * 3] = bc[0] * lit;
      bcArr[o * 3 + 1] = bc[1] * lit;
      bcArr[o * 3 + 2] = bc[2] * lit;
    }
  }

  // The team color the shader draws the flank panels and the pants' stripes
  // in: the first that stands off the cloth it is on.
  function trimOn(it, m, arr, at) {
    const u = it.uni;
    const on = (cloth, others) => {
      const base = rgbOf(cloth);
      for (const hex of [u.trim, ...others]) {
        if (!hex) continue;
        const c = rgbOf(hex);
        if (Math.hypot(Math.sqrt(c[0]) - Math.sqrt(base[0]), Math.sqrt(c[1]) - Math.sqrt(base[1]), Math.sqrt(c[2]) - Math.sqrt(base[2])) > 0.3) return c;
      }
      return base;
    };
    const flank = on(u.jersey, [u.pants, u.stripe]);
    const seam = on(u.pants, [u.jersey, u.socks, u.stripe]);
    for (let n = 0; n < m.verts; n++) arr.set(m.zone[n] === 0 ? seam : flank, (at + n) * 3);
  }
  // Whether a place already holds this player as he is dressed and built now.
  const LOOK = ["team", "jersey", "pants", "socks", "trim", "stripe", "shoe", "glove", "skin"];
  const BUILD = ["w", "d", "limb", "belly", "thigh", "pad", "h", "group"];
  function wearing(pl, it, b) {
    const at = pl.look;
    let same = at.id === it.p.id && at.num === it.p.num && at.side === it.p.side && at.cold === !!it.cold && at.version === opts.numbers.version;
    for (let i = 0; i < LOOK.length && same; i++) same = at[LOOK[i]] === it.uni[LOOK[i]];
    for (let i = 0; i < BUILD.length && same; i++) same = at[BUILD[i]] === b[BUILD[i]];
    return same;
  }

  // Dresses his far copy and his numbers, in his place.
  function paint(pl, it, b, sh) {
    const n = pl.n;
    const f = store ? 0 : n;
    Object.assign(pl.look, { id: it.p.id, num: it.p.num, side: it.p.side, cold: !!it.cold, version: opts.numbers.version });
    for (const f of LOOK) pl.look[f] = it.uni[f];
    for (const f of BUILD) pl.look[f] = b[f];
    pl.shape = sh.key;
    pl.dressed++;
    pl.gear = gearOf(it.p, it.uni, { cold: it.cold });
    it.dress = dressOf(it.p, it.uni, { cold: it.cold });
    farAttrs.position.array.set(sh.far, f * FAR_V * 3);
    farAttrs.normal.array.set(sh.farNor, f * FAR_V * 3);
    wear(it, model.far, farMeta, farAttrs.color.array, farAttrs.aBand.array, farAttrs.aBandCol.array, f * FAR_V);
    trimOn(it, model.far, farAttrs.aTrim.array, f * FAR_V);
    for (const name of ["position", "normal", "color", "aBand", "aBandCol", "aTrim"]) touch(farAttrs[name], n);
    plateAttrs.position.array.set(sh.plate.pos, n * PLATE_V * 3);
    plateAttrs.normal.array.set(sh.plate.nor, n * PLATE_V * 3);
    onBones(plateAttrs.skinIndex.array, n, sh.plate.sj);
    plateAttrs.skinWeight.array.set(sh.plate.sw, n * PLATE_V * 4);
    // His number's cell on the sheet, on both plates.
    const [cu, cv, cw, ch] = opts.numbers.cell(it.p.side, Math.max(0, Math.min(99, it.p.num || 0)));
    let q = n * PLATE_V * 2;
    for (let f = 0; f < 2; f++)
      for (let y = 0; y < PV; y++)
        for (let x = 0; x < PU; x++) {
          plateAttrs.uv.array[q++] = cu + (x / (PU - 1)) * cw;
          plateAttrs.uv.array[q++] = cv + (y / (PV - 1)) * ch;
        }
    for (const a of Object.values(plateAttrs)) touch(a, n);
  }
  function paintNear(pl, it, sh) {
    const near = pl.near;
    near.mesh.geometry.setAttribute("position", sh.body);
    near.mesh.geometry.setAttribute("normal", sh.bodyNor);
    wear(it, model, nearMeta, near.color.array, near.band.array, near.bandCol.array, 0);
    trimOn(it, model, near.trim.array, 0);
    if (store) for (const a of [near.trim, near.color, near.band, near.bandCol]) store.send(a);
    else {
      near.trim.needsUpdate = true;
      near.color.needsUpdate = true;
      near.band.needsUpdate = true;
      near.bandCol.needsUpdate = true;
    }
    near.dressed = pl.dressed;
  }

  // Does what drawing `list` will ask for ahead of time (each man's build,
  // his far copy dressed, and the whole body of anyone whose `soon` is set),
  // a piece at a time until about `ms` have gone by. Says whether all of it
  // is done.
  function prepare(list, ms) {
    const until = performance.now() + ms;
    seat(list);
    for (const it of list) {
      const pl = placeOf.get(it.p.id);
      if (!pl) continue;
      const b = it.build || (it.build = buildOf(it.p, it.uni));
      const far = wearing(pl, it, b);
      const near = !it.soon || (pl.near && pl.near.dressed === pl.dressed);
      if (far && near) continue;
      const sh = shapeOf(b);
      while (sh.left.length) {
        sh.left.shift()();
        if (performance.now() >= until) return false;
      }
      if (!far) {
        paint(pl, it, b, sh);
        if (performance.now() >= until) return false;
      }
      if (it.soon) {
        if (!pl.near) nearBody(pl);
        paintNear(pl, it, sh);
        if (performance.now() >= until) return false;
      }
    }
    return true;
  }

  const qw = Array.from({ length: nb }, () => new THREE.Quaternion());
  const pw = Array.from({ length: nb }, () => V3());
  // Each bone's turn from the bind pose, how much it is scaled, and where it
  // sits once the bones above it are (only a headless man's are).
  const turn = Array.from({ length: nb }, () => new THREE.Quaternion());
  const size = new Float64Array(nb);
  const sits = Array.from({ length: nb }, () => V3());
  const qf = new THREE.Quaternion();
  const grip = [0, 0];
  const S = V3();
  const T = V3();
  const u = V3();
  const E = V3();
  const up = V3();
  const fw = V3();
  const headR = V3();
  const hc = V3();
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
  const put = (out, v) => {
    out[0] = v.x;
    out[1] = v.y;
    out[2] = v.z;
    return out;
  };
  // What a player's gear hangs from, filled in for each in turn.
  const at3 = () => [0, 0, 0];
  const rt = at3();
  const u2 = at3();
  const f3 = at3();
  const hung = {
    p: null,
    b: null,
    uni: null,
    gear: null,
    k: 1,
    head: { rt, u2, fw: f3, hc: at3(), hr: 0 },
    pelvis: at3(),
    spine: null,
    hipRight: null,
    knees: [{ hip: at3(), knee: at3(), ankle: at3() }, { hip: at3(), knee: at3(), ankle: at3() }],
    leftArm: { elbow: at3(), wrist: at3() },
    headless: false,
    bare: false,
  };
  const inHands = { arms: [{ hand: null }, { hand: null }] };
  // The uniform colors each helmet was last painted.
  const shellOf = new Array(cap).fill("");
  const stripeOf = new Array(cap).fill("");
  for (let n = 0; n < cap; n++) {
    shell.setColorAt(n, tmpC.set("#ffffff"));
    stripe.setColorAt(n, tmpC);
    chinstrap.setColorAt(n, tmpC.set("#a9a8a2"));
  }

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

  // Writes a bone's matrix, as three.js's Skeleton would: the turn and scale
  // from the bind pose about where the bone was in it (b), moved to `p`.
  function write(out, o, q, s, k, p, b) {
    const sk = s * k;
    const x2 = q.x + q.x;
    const y2 = q.y + q.y;
    const z2 = q.z + q.z;
    const xx = q.x * x2;
    const xy = q.x * y2;
    const xz = q.x * z2;
    const yy = q.y * y2;
    const yz = q.y * z2;
    const zz = q.z * z2;
    const wx = q.w * x2;
    const wy = q.w * y2;
    const wz = q.w * z2;
    const m0 = (1 - yy - zz) * sk;
    const m1 = (xy + wz) * sk;
    const m2 = (xz - wy) * sk;
    const m4 = (xy - wz) * sk;
    const m5 = (1 - xx - zz) * sk;
    const m6 = (yz + wx) * sk;
    const m8 = (xz + wy) * sk;
    const m9 = (yz - wx) * sk;
    const m10 = (1 - xx - yy) * sk;
    out[o] = m0;
    out[o + 1] = m1;
    out[o + 2] = m2;
    out[o + 3] = 0;
    out[o + 4] = m4;
    out[o + 5] = m5;
    out[o + 6] = m6;
    out[o + 7] = 0;
    out[o + 8] = m8;
    out[o + 9] = m9;
    out[o + 10] = m10;
    out[o + 11] = 0;
    out[o + 12] = p.x * k - (m0 * b.x + m4 * b.y + m8 * b.z);
    out[o + 13] = p.y * k - (m1 * b.x + m5 * b.y + m9 * b.z);
    out[o + 14] = p.z * k - (m2 * b.x + m6 * b.y + m10 * b.z);
    out[o + 15] = 1;
  }

  // His arm is not the joints' arm: the bones are other lengths and his
  // shoulder sits where his own frame puts it. So it is solved again, from
  // his shoulder, to put the middle of his palm where the joints have the
  // hand, with the elbow on the side theirs is.
  function arm(L, from, J, k) {
    S.copy(from).multiplyScalar(k);
    T.set(J.hand[0], J.hand[1], J.hand[2]);
    const la = L.upperLen * k;
    const lb = L.foreLen * k;
    u.subVectors(T, S);
    const far = u.length();
    const reach = Math.max(Math.abs(la - lb) + 1e-3, Math.min(la + lb - 1e-3, far));
    if (far > 1e-6) u.multiplyScalar(1 / far);
    else u.set(J.elbow[0] - J.sh[0], J.elbow[1] - J.sh[1], J.elbow[2] - J.sh[2]).normalize();
    const along = (la * la - lb * lb + reach * reach) / (2 * reach);
    const out = Math.sqrt(Math.max(0, la * la - along * along));
    E.set(J.elbow[0], J.elbow[1], J.elbow[2]).sub(S);
    E.addScaledVector(u, -E.dot(u));
    if (E.lengthSq() < 1e-8) E.set(0, 0, -1).addScaledVector(u, u.z);
    E.normalize().multiplyScalar(out).addScaledVector(u, along);
    d.copy(E).normalize();
    d2.copy(u).multiplyScalar(reach).sub(E).normalize();
    bend(pole, d, d2, L.upper, L.armH, turn[iChest]);
    L.arm[0].to.copy(d);
    L.arm[0].pole.copy(pole);
    L.arm[1].to.copy(d2);
    L.arm[1].pole.copy(pole);
  }
  function leg(L, J) {
    dirOf(d, J.hip, J.knee);
    dirOf(d2, J.knee, J.ankle);
    bend(pole, d, d2, L.thigh, L.legH, turn[iPelvis]);
    L.leg[0].to.copy(d);
    L.leg[0].pole.copy(pole);
    L.leg[1].to.copy(d2);
    L.leg[1].pole.copy(pole);
    dirOf(L.leg[2].to, J.ankle, J.toe);
    L.leg[2].pole.copy(pole);
  }

  // His arms as helmet-hold.js has them, `w` of the way from his own.
  let holding = null;
  const heldAt = new Array(nb).fill(null);
  const long = new Array(nb).fill(null);
  for (const h of held) {
    heldAt[h.iEl] = () => h.el;
    heldAt[limb[h.side].iHand] = () => h.wr;
    long[h.iSh] = () => h.up;
    long[h.iEl] = () => h.lo;
  }
  const hq = new THREE.Quaternion();
  const hv = V3();
  const hw = V3();
  function holdArms(hold, k) {
    const hr = helmetR * k;
    hc.copy(headLocal).applyQuaternion(qw[iHead]).add(pw[iHead]).multiplyScalar(k);
    const L = limb[1], Hd = held[1];
    holding = hold.fit({ eye: [hc.x + fw.x * hr * 0.55, hc.y + fw.y * hr * 0.55, hc.z + fw.z * hr * 0.55 + hr * 0.1], upper: L.upperLen * k, fore: Hd.fore * k, wrist: Hd.wrist * k, skin: 0.016 * k, long: true });
  }
  function heldArm(side, from, J, k) {
    const L = limb[side], Hd = held[side], A = holding.arms[side], w = holding.w;
    // His own arm, to come from.
    let own = null;
    if (w < 1) {
      arm(L, from, J, k);
      const el = d.clone().multiplyScalar(L.upperLen).add(from);
      const wr = d2.clone().multiplyScalar(Hd.fore).add(el);
      Hd.own = put(Hd.own || [0, 0, 0], d2.clone().multiplyScalar(L.foreLen).add(el).multiplyScalar(k));
      const q = new THREE.Quaternion().setFromRotationMatrix(frame(tm, L.arm[1].to, L.arm[1].pole, e2, e3)).multiply(L.arm[1].inv);
      own = { sh: from.clone(), el, wr, q };
    }
    d.fromArray(A.along);
    pole.fromArray(A.face);
    Hd.q.setFromRotationMatrix(frame(tm, d, pole, e2, e3)).multiply(Hd.inv);
    Hd.on = A;
    const g = 1 + (holding.scale - 1) * w;
    Hd.g = g;
    S.fromArray(A.sh).multiplyScalar(1 / k);
    E.fromArray(A.elbow).multiplyScalar(1 / k);
    T.fromArray(A.wrist).multiplyScalar(1 / k);
    if (own) {
      S.lerpVectors(own.sh, S, w);
      E.lerpVectors(own.el, E, w);
      T.lerpVectors(own.wr, T, w);
      Hd.q.slerpQuaternions(own.q, Hd.q.clone(), w);
    }
    from.copy(S);
    Hd.el = (Hd.el || V3()).copy(E);
    Hd.wr = (Hd.wr || V3()).copy(T);
    Hd.up = S.distanceTo(E) / (L.upperLen * g);
    Hd.lo = E.distanceTo(T) / (Hd.fore * g);
    d.subVectors(E, S).normalize();
    d2.subVectors(T, E).normalize();
    pole.crossVectors(d, d2);
    if (pole.lengthSq() < 1e-6) bend(pole, d, d2, L.upper, L.armH, turn[iChest]);
    pole.normalize();
    L.arm[0].to.copy(d);
    L.arm[0].pole.copy(pole);
    L.arm[1].to.copy(d2);
    // The forearm turns most of the way with the hand.
    hq.setFromRotationMatrix(frame(tm, d2, pole, e2, e3)).multiply(L.arm[1].inv);
    hv.copy(Hd.palmOut).applyQuaternion(hq);
    hw.copy(Hd.palmOut).applyQuaternion(Hd.q);
    hv.addScaledVector(d2, -hv.dot(d2)).normalize();
    hw.addScaledVector(d2, -hw.dot(d2)).normalize();
    const twist = Math.atan2(t1.crossVectors(hv, hw).dot(d2), hv.dot(hw));
    L.arm[1].pole.copy(pole).applyAxisAngle(d2, twist * 0.75);
  }
  // While his arms are drawn for the view from his helmet, the rest of him
  // is drawn down out of that view, each shoulder to where its arm hangs.
  const ofArm = H.bones.map((b, i) => inArm[i] || /^upperarm/.test(b.name));
  const clavOf = H.bones.map((b) => (/^clavicle_l/.test(b.name) ? 0 : /^clavicle_r/.test(b.name) ? 1 : -1));
  function tuckTrunk(out, k) {
    const w = holding.w;
    const g = 1 + (0.02 - 1) * w;
    for (let i = 0; i < nb; i++) {
      if (ofArm[i]) continue;
      const c = clavOf[i];
      if (c >= 0) hv.fromArray(holding.arms[c].sh);
      else hv.fromArray(holding.under);
      hv.multiplyScalar(1 / k).lerp(sits[i], 1 - w);
      write(out, i * 16, turn[i], size[i] * g, k, hv, bp[i]);
    }
  }
  // The faces of his arms alone, for a rung that draws everyone else from
  // the far copy.
  let armsOnly = null;
  function armFaces() {
    if (armsOnly) return armsOnly;
    const on = (v) => { for (let j = 0; j < 4; j++) if (nearWeights.sw[v * 4 + j] && ofArm[nearWeights.sj[v * 4 + j]]) return true; return false; };
    const keep = [];
    for (let i = 0; i < model.index.length; i += 3) if (on(model.index[i]) || on(model.index[i + 1]) || on(model.index[i + 2])) keep.push(model.index[i], model.index[i + 1], model.index[i + 2]);
    return (armsOnly = new THREE.BufferAttribute(new model.index.constructor(keep), 1));
  }
  // Draws a written bone out along `dir` about the point `p`.
  function stretch(out, o, dir, by, p, k) {
    const e = by - 1;
    for (let c = 0; c < 16; c += 4) {
      const x = out[o + c] - (c === 12 ? p.x * k : 0), y = out[o + c + 1] - (c === 12 ? p.y * k : 0), z = out[o + c + 2] - (c === 12 ? p.z * k : 0);
      const m = (x * dir.x + y * dir.y + z * dir.z) * e;
      out[o + c] += dir.x * m;
      out[o + c + 1] += dir.y * m;
      out[o + c + 2] += dir.z * m;
    }
  }
  // How far the end of a finger bone stands off the ball with the bone bent
  // `a`, less the thickness of the finger. `reachOf` sets up the bone: its
  // end turns about `bendAx` from `bend0` toward `bend1`, off the point `bendC`.
  const tipAt = [0, 0, 0];
  const bendAx = V3(), bendC = V3(), bend0 = V3(), bend1 = V3();
  let tipPad = 0;
  function reachOf(i, f, scale, k, pad) {
    bendAx.copy(f.axis).applyQuaternion(qw[i]);
    bend0.copy(f.next).multiplyScalar(scale * k).applyQuaternion(qw[i]);
    bendC.copy(bendAx).multiplyScalar(bendAx.dot(bend0));
    bend0.sub(bendC);
    bend1.crossVectors(bendAx, bend0);
    bendC.addScaledVector(sits[i], k);
    tipPad = pad;
  }
  function tipGap(a) {
    const co = Math.cos(a), si = Math.sin(a);
    tipAt[0] = bendC.x + bend0.x * co + bend1.x * si;
    tipAt[1] = bendC.y + bend0.y * co + bend1.y * si;
    tipAt[2] = bendC.z + bend0.z * co + bend1.z * si;
    return holding.gap(tipAt) - tipPad;
  }
  // The bend that lays the end of the bone on the ball.
  function wrapBend(i, f, scale, k) {
    reachOf(i, f, scale, k, (f.joint === 2 ? 0.008 : f.thumb && f.joint === 0 ? 0.022 : 0.011) * scale * k);
    const lo = f.thumb ? (f.joint === 0 ? -0.9 : -0.6) : f.joint === 0 ? -0.6 : -0.3;
    const hi = f.thumb ? 0.6 : f.joint === 0 ? 1.0 : 1.2;
    let a = lo;
    let ga = tipGap(a);
    if (ga <= 0) return lo;
    let best = a, least = ga;
    const N = 6;
    for (let n = 1; n <= N; n++) {
      let b = lo + ((hi - lo) * n) / N;
      const gb = tipGap(b);
      if (gb <= 0) {
        let g1 = gb;
        for (let m = 0; m < 3; m++) {
          const mid = a + ((b - a) * ga) / (ga - g1);
          const gc = tipGap(mid);
          if (gc > 0) { a = mid; ga = gc; } else { b = mid; g1 = gc; }
        }
        return a + ((b - a) * ga) / (ga - g1);
      }
      if (gb < least) { least = gb; best = b; }
      a = b;
      ga = gb;
    }
    return best;
  }
  function heldFinger(i, f, fingers, scale, k) {
    const A = held[f.side].on, w = holding.w;
    const g = grip[f.side];
    const open = (f.thumb ? CURL.thumbOpen : CURL.open)[f.joint];
    const ball = (f.thumb ? CURL.thumbBall : CURL.ball)[f.joint];
    const own = fingers ? open + (ball - open) * g : 0;
    let want = f.thumb ? HELD_THUMB[f.joint] * A.thumb : HELD_CURL[f.joint] * A.curl * (1 + 0.08 * f.n);
    if (f.fan) qw[i].multiply(qf.setFromAxisAngle(f.fan, f.fanBy * (f.thumb ? A.open : A.spread) * w));
    if (A.on > 0) {
      sits[i].copy(lp[i]).multiplyScalar(scale).applyQuaternion(qw[parent[i]]).add(sits[parent[i]]);
      want += (wrapBend(i, f, scale, k) - want) * A.on;
    }
    qw[i].multiply(qf.setFromAxisAngle(f.axis, own + (want - own) * w));
  }

  // Works out one player's bones from his joints J and writes them into his
  // place. fingers: whether his hands are close enough to see them bend.
  function pose(out, J, k, fingers, headless, hold = null) {
    holding = null;
    // What each aimed bone points along, and the line that fixes its roll.
    headR.crossVectors(fw, up).normalize();
    trunk.pelvis.to.fromArray(J.spine);
    trunk.pelvis.pole.fromArray(J.hipRight);
    trunk.spine1.to.fromArray(J.spine);
    mix(trunk.spine1.pole, J.hipRight, J.right, 0.33);
    trunk.spine2.to.fromArray(J.spine);
    mix(trunk.spine2.pole, J.hipRight, J.right, 0.66);
    trunk.chest.to.fromArray(J.spine);
    trunk.chest.pole.fromArray(J.right);
    mix(trunk.neck.to, J.spine, J.headUp, 0.5);
    mix(trunk.neck.pole, J.right, put(rt, headR), 0.5);
    trunk.head.to.copy(up);
    trunk.head.pole.copy(headR);

    for (let i = 0; i < nb; i++) {
      const a = byBone[i];
      const par = parent[i];
      // Where the bone sits follows from the bones above it.
      if (par < 0) pw[i].copy(bp[i]);
      else if (holding && heldAt[i]) pw[i].copy(heldAt[i]());
      else if (i === iPelvis) pw[i].set(J.pelvis[0] / k, J.pelvis[1] / k, J.pelvis[2] / k);
      else pw[i].copy(lp[i]).applyQuaternion(qw[par]).add(pw[par]);
      if (a) {
        // Limbs are worked out once the body they hang from is known.
        if (a.first === "arm") {
          if (hold && a.side === 0) holdArms(hold, k);
          if (holding) heldArm(a.side, pw[i], J.arms[a.side], k);
          else arm(limb[a.side], pw[i], J.arms[a.side], k);
        } else if (a.first === "leg") leg(limb[a.side], J.legs[a.side]);
        turn[i].setFromRotationMatrix(frame(tm, a.to, a.pole, e2, e3)).multiply(a.inv);
        qw[i].multiplyQuaternions(turn[i], bq[i]);
        if (i === iPelvis) {
          // His lower foot goes where the joints have theirs: his legs
          // are not quite the joints' lengths, so his hips ride that
          // much higher or lower, and everything above them with them.
          let low = Infinity;
          for (let side = 0; side < 2; side++) {
            const L = limb[side];
            const g = J.legs[side];
            const z = pw[i].z + t1.copy(lp[L.iThigh]).applyQuaternion(qw[i]).z + dirOf(d, g.hip, g.knee).z * L.thighLen + dirOf(d2, g.knee, g.ankle).z * L.shinLen;
            low = Math.min(low, z);
          }
          pw[i].z += Math.min(J.legs[0].ankle[2], J.legs[1].ankle[2]) / k - low;
        }
      } else if (par < 0) {
        qw[i].copy(bq[i]);
        turn[i].identity();
      } else if (holding && (i === limb[0].iHand || i === limb[1].iHand)) {
        turn[i].copy(held[i === limb[0].iHand ? 0 : 1].q);
        qw[i].multiplyQuaternions(turn[i], bq[i]);
      } else if (holding && finger[i]) {
        qw[i].multiplyQuaternions(qw[par], lq[i]);
        heldFinger(i, finger[i], fingers, size[par], k);
        turn[i].multiplyQuaternions(qw[i], bi[i]);
      } else {
        qw[i].multiplyQuaternions(qw[par], lq[i]);
        // (Fingers are too small to see on the far copy: left straight.)
        const f = fingers ? finger[i] : null;
        if (f) {
          const g = grip[f.side];
          const open = (f.thumb ? CURL.thumbOpen : CURL.open)[f.joint];
          const ball = (f.thumb ? CURL.thumbBall : CURL.ball)[f.joint];
          qw[i].multiply(qf.setFromAxisAngle(f.axis, open + (ball - open) * g));
          turn[i].multiplyQuaternions(qw[i], bi[i]);
        } else turn[i].copy(turn[par]);
      }
      // The player the camera sits in has no head: it is drawn down to
      // nothing at the top of his neck, on both bodies.
      const above = par < 0 ? 1 : size[par];
      size[i] = headless && i === iNeck ? above * 0.05 : headless && i === iHead ? above * NO_HEAD : above;
      if (holding && a && a.first === "arm") {
        size[i] = held[a.side].g;
        sits[i].copy(pw[i]);
      } else if (holding && heldAt[i]) sits[i].copy(pw[i]);
      else if (above === 1) sits[i].copy(pw[i]);
      else {
        sits[i].copy(lp[i]).multiplyScalar(above).applyQuaternion(qw[par]).add(sits[par]);
        if (holding && inArm[i]) pw[i].copy(sits[i]);
      }
      write(out, i * 16, turn[i], size[i], k, sits[i], bp[i]);
      if (holding && a && long[i]) stretch(out, i * 16, a.to, long[i](), sits[i], k);
    }
  }

  const scaled = (out, v, k) => {
    out[0] = v.x * k;
    out[1] = v.y * k;
    out[2] = v.z * k;
    return out;
  };
  const palm = (side, k) => {
    const w = pw[limb[side].iHand];
    const m = pw[limb[side].iPalm];
    return [(w.x + (m.x - w.x) * PALM) * k, (w.y + (m.y - w.y) * PALM) * k, (w.z + (m.z - w.z) * PALM) * k];
  };

  // list: as bodies.update takes it, and each item's `near` says he is large
  // enough on the screen for the whole body. builds: how many whole bodies
  // may be made or dressed for it now; anyone past that is drawn from his
  // far copy until a later call. Returns the same Map each time. (What is in
  // it is new each time: the caller may keep where a man's eyes were.)
  function update(list, scale = 1, builds = Infinity) {
    info.clear();
    drawn.near = 0;
    drawn.far = 0;
    if (headShadow) headShadow.visible = false;
    show.far.fill(0);
    show.shade.fill(0);
    show.number.fill(0);
    for (const pl of places) if (pl.near) pl.near.mesh.visible = false;
    gearLayer.begin();
    seat(list);
    let painted = false;
    let n = -1;
    let spared = false;
    for (const it of list) {
      const p = it.p;
      const pl = placeOf.get(p.id);
      if (!pl) continue;
      n++;
      const b = it.build || (it.build = buildOf(p, it.uni));
      const J = it.J || solve(it.pose, p, b, scale, it.x ?? p.x, it.y ?? p.y);
      const k = J.k;
      if (!wearing(pl, it, b)) paint(pl, it, b, wholeShape(b));
      // One body in the picture; the far copy alone in the shadow pass.
      const hideBody = !!(it.headless && (it.hideBody || it.pose.kind === "down"));
      // His own arms, seen from his helmet, are always the whole body's:
      // the far copy's few long faces tear this close to the eye.
      const own = !!it.hold && !!it.headless && (!hideBody || !!it.hold.lower);
      let near = (!!it.near || own) && (!hideBody || own);
      if (near && !(pl.near && pl.near.dressed === pl.dressed)) {
        if (own || builds-- > 0) {
          if (!pl.near) nearBody(pl);
          paintNear(pl, it, wholeShape(b));
        } else near = false;
      }
      show.shade[pl.n] = 1;
      if (!hideBody) {
        show.number[pl.n] = 1;
        if (!near) show.far[pl.n] = 1;
        drawn[near ? "near" : "far"]++;
      }

      // Hands: closed round the ball when he has it (the right, and the left
      // too when both are on it), hanging open otherwise.
      const has = HOLDS[it.pose.kind] ? 1 : 0;
      grip[0] = has ? (it.pose.tuck != null ? it.pose.tuck : it.pose.grip === "both" ? 1 : 0) : 0;
      grip[1] = has;
      up.fromArray(J.headUp);
      fw.fromArray(J.headFwd);
      pose(pl.bones, J, k, near, !!it.headless, own ? it.hold : null);
      if (it.standIn) show.shade[pl.n] = 0;
      const tucked = holding && near;
      if (tucked) show.number[pl.n] = 0;
      if (near) {
        pl.near.mesh.visible = true;
        const faces = tucked && (it.spare || hideBody) && holding.w >= 1 ? armFaces() : base.index;
        if (pl.near.mesh.geometry.index !== faces) pl.near.mesh.geometry.setIndex(faces);
        const mesh = pl.near.mesh;
        if (shared && !(tucked && spared)) {
          mesh.skeleton = bones;
          shared.read(mesh, (tucked ? cap : pl.n) * nb);
          if (tucked) {
            spared = true;
            spare.set(pl.bones);
            tuckTrunk(spare, k);
          }
        } else {
          if (shared) {
            mesh.skeleton = pl.near.own ||= new BoneSheet(nb);
            shared.read(mesh, 0);
          }
          mesh.skeleton.boneMatrices.set(pl.bones);
          if (tucked) tuckTrunk(mesh.skeleton.boneMatrices, k);
          mesh.skeleton.boneTexture.needsUpdate = true;
        }
      }
      // (His hidden body, and its shadow, stay as they are.)
      if (hideBody && holding) pose(pl.bones, J, k, false, true);

      // Helmet, on his own head. The player the camera sits in has neither:
      // a stand-in throws his helmet's shadow.
      const hr = helmetR * k;
      hc.copy(headLocal).applyQuaternion(qw[iHead]).add(pw[iHead]).multiplyScalar(k);
      const hs = it.headless ? 0 : hr;
      put(rt, headR);
      put(u2, up);
      put(f3, fw);
      if (it.headless && headShadow && !it.standIn) {
        basis(headShadow.matrix, rt, u2, f3, hr, hr, hr, hc.x, hc.y, hc.z);
        headShadow.matrixWorldNeedsUpdate = true;
        headShadow.visible = true;
      }
      basis(M, rt, u2, f3, hs, hs, hs, hc.x, hc.y, hc.z);
      shell.setMatrixAt(n, M);
      stripe.setMatrixAt(n, M);
      chinstrap.setMatrixAt(n, M);
      if (shellOf[n] !== it.uni.helmet || stripeOf[n] !== it.uni.stripe) {
        shell.setColorAt(n, tmpC.set((shellOf[n] = it.uni.helmet)));
        stripe.setColorAt(n, tmpC.set((stripeOf[n] = it.uni.stripe)));
        painted = true;
      }

      if (!hideBody && !tucked) {
        hung.p = p;
        hung.b = b;
        hung.uni = it.uni;
        hung.gear = it.gear || pl.gear;
        hung.k = k;
        put(hung.head.hc, hc);
        hung.head.hr = hr;
        scaled(hung.pelvis, pw[iPelvis], k);
        hung.spine = J.spine;
        hung.hipRight = J.hipRight;
        for (let side = 0; side < 2; side++) {
          scaled(hung.knees[side].hip, pw[limb[side].iThigh], k);
          scaled(hung.knees[side].knee, pw[limb[side].iCalf], k);
          scaled(hung.knees[side].ankle, pw[limb[side].iFoot], k);
        }
        scaled(hung.leftArm.elbow, pw[iElbowL], k);
        scaled(hung.leftArm.wrist, pw[limb[0].iHand], k);
        hung.headless = !!it.headless;
        gearLayer.add(hung);
      }

      const hands = [palm(0, k), palm(1, k)];
      inHands.arms[0].hand = hands[0];
      inHands.arms[1].hand = hands[1];
      inHands.k = k;
      if (holding && holding.w < 1) {
        // Where his own hands would have the ball, to come from.
        inHands.arms[0].hand = held[0].own;
        inHands.arms[1].hand = held[1].own;
        holding.ball.own = ballInHands(inHands, it.pose);
      }
      info.set(p.id, {
        head: [hc.x, hc.y, hc.z + hr * 1.25],
        eye: [hc.x + fw.x * hr * 0.55, hc.y + fw.y * hr * 0.55, hc.z + fw.z * hr * 0.55 + hr * 0.1],
        look: [fw.x, fw.y, fw.z],
        chest: [pw[iChest].x * k, pw[iChest].y * k, pw[iChest].z * k],
        hands,
        ball: holding && holding.ball ? holding.ball.at : ballInHands(inHands, it.pose),
        kind: it.pose.kind,
      });
    }
    n++;
    if (n) bones.boneTexture.needsUpdate = true;
    drawRuns(farBodies, show.far, shown.far, FAR_I);
    if (shades) drawRuns(shades, show.shade, shown.shade, FAR_I);
    drawRuns(numbers, show.number, shown.number, PLATE_I);
    for (const m of [shell, stripe, chinstrap]) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
    }
    if (painted) {
      shell.instanceColor.needsUpdate = true;
      stripe.instanceColor.needsUpdate = true;
    }
    gearLayer.end();
    if (sendColors) sendColors();
    group.visible = n > 0;
    return info;
  }

  // Whether the players' bodies take cast shadows.
  function takeShadows(on) {
    if (farBodies.receiveShadow === on) return;
    farBodies.receiveShadow = on;
    for (const pl of places) if (pl.near) pl.near.mesh.receiveShadow = on;
  }
  // Whether the small things on them (cages, hair, towels) throw shadows.
  // Their bodies and helmets always do.
  const casts = Object.values(gearLayer.parts).filter((m) => m.castShadow);
  function gearShadows(on) {
    for (const m of casts) m.castShadow = on;
  }

  // drawn: how many players the last update drew from each body. bones: how
  // many a player has; sheet: everyone's, as they are drawn.
  return { group, update, prepare, takeShadows, gearShadows, info, drawn, triangles: H.tris, farTriangles: model.far.tris, bones: nb, sheet: bones, placeOf: (id) => placeOf.get(id) };
}
