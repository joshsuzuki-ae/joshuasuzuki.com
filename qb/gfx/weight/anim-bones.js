// Keeps the bones of one squad player (players/squad.js) up to date at
// less cost, with the same matrices.
//
// three.js works out a bone's Euler angles whenever its quaternion is set,
// and recomputes every matrix again each time the scene is drawn. Here the
// angles are worked out only if someone reads them, and the matrices made
// when the player is posed are kept until something above them moves.
import { THREE } from "../render/shared.js";
import { NB, PARENT } from "../anim/skeleton.js";
import { smooth } from "../players/util.js";

const plain = THREE.Object3D.prototype.updateMatrixWorld;

function same(a, b) {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
  return true;
}
function keep(a, b) { for (let i = 0; i < 16; i++) a[i] = b[i]; }

// Whether `o` still has the transform `t` noted.
function held(o, t) {
  const p = o.position, q = o.quaternion, s = o.scale;
  return t[0] === p.x && t[1] === p.y && t[2] === p.z && t[3] === q._x && t[4] === q._y && t[5] === q._z && t[6] === q._w && t[7] === s.x && t[8] === s.y && t[9] === s.z;
}
function note(o, t) {
  const p = o.position, q = o.quaternion, s = o.scale;
  t[0] = p.x; t[1] = p.y; t[2] = p.z; t[3] = q._x; t[4] = q._y; t[5] = q._z; t[6] = q._w; t[7] = s.x; t[8] = s.y; t[9] = s.z;
}

// me: { root, tilt, bones, skeleton }. Returns null where this three.js
// does not offer what is needed.
export function keepBones(me) {
  const { root, tilt, bones, skeleton } = me;
  if (typeof bones[0].quaternion._onChange !== "function" || bones[0].parent !== tilt) return null;
  for (let i = 1; i < NB; i++) if (!(PARENT[i] >= 0 && PARENT[i] < i)) return null;
  const K = { stale: true, above: new Float64Array(16), root: new Float64Array(10), tilt: new Float64Array(10), kids: 0, quats: [], skinned: false, into: null, build: null };
  for (let i = 0; i < NB; i++) {
    const b = bones[i], q = b.quaternion, e = b.rotation;
    let old = false;
    q._onChange(() => { old = true; K.stale = true; });
    Object.defineProperty(b, "rotation", { configurable: true, enumerable: true, get() { if (old) { old = false; e.setFromQuaternion(q, undefined, false); } return e; } });
    b.updateWorldMatrix = (up, down, force) => { K.stale = true; THREE.Object3D.prototype.updateWorldMatrix.call(b, up, down, force); };
    K.quats.push(q);
  }

  function build() {
    const up = root.parent;
    root.updateMatrix();
    if (up) { keep(K.above, up.matrixWorld.elements); root.matrixWorld.multiplyMatrices(up.matrixWorld, root.matrix); }
    else root.matrixWorld.copy(root.matrix);
    root.matrixWorldNeedsUpdate = false;
    tilt.updateMatrix();
    tilt.matrixWorld.multiplyMatrices(root.matrixWorld, tilt.matrix);
    tilt.matrixWorldNeedsUpdate = false;
    for (let i = 0; i < NB; i++) {
      const b = bones[i], p = PARENT[i] < 0 ? tilt : bones[PARENT[i]];
      b.matrix.compose(b.position, K.quats[i], b.scale);
      b.matrixWorld.multiplyMatrices(p.matrixWorld, b.matrix);
      b.matrixWorldNeedsUpdate = false;
      const c = b.children;
      for (let j = 0; j < c.length; j++) if (!c[j].isBone) c[j].updateMatrixWorld(true);
    }
    const c = tilt.children;
    for (let j = 0; j < c.length; j++) if (c[j] !== bones[0]) c[j].updateMatrixWorld(true);
    const r = root.children;
    for (let j = 0; j < r.length; j++) if (r[j] !== tilt) r[j].updateMatrixWorld(true);
    K.kids = c.length + r.length * 64;
    note(root, K.root); note(tilt, K.tilt);
    K.stale = false; K.skinned = false;
  }

  // Asked by the scene before it draws.
  root.updateMatrixWorld = function () {
    const up = root.parent;
    if (K.stale || root.matrixWorldNeedsUpdate || !up || !same(K.above, up.matrixWorld.elements) || !held(root, K.root) || !held(tilt, K.tilt) || K.kids !== tilt.children.length + root.children.length * 64) {
      if (!up || !root.matrixAutoUpdate) { plain.call(root, true); K.stale = true; K.skinned = false; return; }
      build();
    }
  };
  K.build = build;

  // The skin's matrices change only when the bones' do.
  const skin = skeleton.update;
  skeleton.update = function () {
    if (K.skinned && !K.stale && K.into === skeleton.boneMatrices) return;
    skin.call(skeleton);
    K.into = skeleton.boneMatrices; K.skinned = true;
  };
  return K;
}

// Sets the bones' turns from a pose. `still` names two bones left unturned.
export function turnBones(K, q, a = -1, b = -1) {
  const Q = K.quats;
  for (let i = 1; i < NB; i++) {
    const o = Q[i], j = i * 4;
    if (i === a || i === b) o.set(0, 0, 0, 1);
    else o.set(q[j], q[j + 1], q[j + 2], q[j + 3]);
  }
  K.stale = true;
}

// drive() of squad.js for a player whose hips and knees pieces/deform.js
// drives right after: only the arms' weights are left to work out.
export function driveArms(sk, q, out, l, r) {
  const S = sk.sides;
  out[l] = armOf(q, S[0].arm); out[r] = armOf(q, S[1].arm);
}
function armOf(q, A) {
  const o = A.a * 4, v = A.U, x = q[o], y = q[o + 1], z = q[o + 2], w = q[o + 3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  const b = v[1] + w * ty + z * tx - x * tz, c = v[2] + w * tz + x * ty - y * tx;
  return smooth(0.1, 0.9, c + Math.max(b, 0));
}
