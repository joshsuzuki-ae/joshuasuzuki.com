// The joints cross shadows are thrown from. Where players are drawn with
// skeletons, the joints come from their bones, which can stand half a
// yard from the simulation's while a player runs or is tackled.

// Slots of one body, three numbers each.
export const PELVIS = 0, CHEST = 1, NECK = 2, HEAD = 3;
export const HIP = 4, KNEE = 5, ANKLE = 6, TOE = 7; // + 4 for the other leg
export const SHOULDER = 12, ELBOW = 13, HAND = 14; // + 3 for the other arm
const SLOTS = 18;

const BONES = ["pelvis", "spine_03", "neck_01", "head",
  "thigh_l", "calf_l", "foot_l", "ball_l", "thigh_r", "calf_r", "foot_r", "ball_r",
  "upperarm_l", "lowerarm_l", "hand_l", "upperarm_r", "lowerarm_r", "hand_r"];
const OPTIONAL = new Set([TOE, TOE + 4]);
// Skeleton units to the units the limb radii are given in.
const FIT = 1.08;

export function createBodies(most = 48) {
  const pts = new Float32Array(most * SLOTS * 3), size = new Float32Array(most);
  const out = { pts, size, count: 0, stride: SLOTS * 3 };
  const known = new WeakMap();
  let squad = null, wait = 0;

  const put = (o, i, x, y, z) => { const j = o + i * 3; pts[j] = x; pts[j + 1] = y; pts[j + 2] = z; };
  const putV = (o, i, v) => put(o, i, v[0], v[1], v[2]);

  function find(scene) {
    if (squad && squad.parent && squad.parent.parent) return squad;
    squad = null;
    if (wait-- > 0) return null;
    wait = 30;
    for (const a of scene.children) for (const b of a.children) if (b.name === "players") return (squad = b);
    return null;
  }

  function rigOf(root) {
    let rig = known.get(root);
    if (rig !== undefined) return rig;
    const by = {};
    root.traverse((o) => { if (o.isBone) by[o.name === "Head" ? "head" : o.name] = o; });
    const bones = BONES.map((n) => by[n] || null);
    rig = bones.every((b, i) => b || OPTIONAL.has(i)) ? { bones, fingers: [by.fingers_l, by.fingers_r], girth: 1 } : null;
    if (rig) {
      // Broader builds throw broader shadows.
      const span = Math.abs(bones[SHOULDER].position.x) + Math.abs(bones[SHOULDER].parent && bones[SHOULDER].parent.isBone ? bones[SHOULDER].parent.position.x : 0);
      if (span > 0.1) rig.girth = Math.min(1.2, Math.max(0.88, 0.5 + 0.5 * (span / 0.22)));
    }
    known.set(root, rig);
    return rig;
  }

  function fromBones(root, rig) {
    const o = out.count * SLOTS * 3, k = (root.scale.x || 1) * FIT, B = rig.bones;
    for (let i = 0; i < SLOTS; i++) {
      const m = (B[i] || B[i - 1]).matrixWorld.elements;
      put(o, i, m[12], m[13], m[14]);
    }
    // The helmet's middle sits a little above and ahead of its bone.
    const h = B[HEAD].matrixWorld.elements;
    put(o, HEAD, h[12] + h[4] * 0.05 + h[8] * 0.02, h[13] + h[5] * 0.05 + h[9] * 0.02, h[14] + h[6] * 0.05 + h[10] * 0.02);
    // The chest bone lies on the spine; the body's middle is ahead of it.
    const c = B[CHEST].matrixWorld.elements;
    put(o, CHEST, c[12] + c[8] * 0.05, c[13] + c[9] * 0.05, c[14] + c[10] * 0.05);
    for (let s = 0; s < 2; s++) {
      const f = rig.fingers[s];
      if (f) { const m = f.matrixWorld.elements; put(o, HAND + s * 3, m[12], m[13], m[14]); }
    }
    size[out.count++] = k * rig.girth;
  }

  function fromJoints(J, scale) {
    const o = out.count * SLOTS * 3;
    putV(o, PELVIS, J.pelvis); putV(o, CHEST, J.chest || J.pelvis); putV(o, NECK, J.neck || J.chest || J.pelvis); putV(o, HEAD, J.head || J.neck || J.chest || J.pelvis);
    for (let s = 0; s < 2; s++) {
      const l = (J.legs && J.legs[s]) || {}, a = (J.arms && J.arms[s]) || {};
      const hip = l.hip || J.pelvis, knee = l.knee || hip, ankle = l.ankle || knee;
      putV(o, HIP + s * 4, hip); putV(o, KNEE + s * 4, knee); putV(o, ANKLE + s * 4, ankle); putV(o, TOE + s * 4, l.toe || ankle);
      const sh = a.sh || J.chest || J.pelvis, hand = a.hand || sh;
      putV(o, SHOULDER + s * 3, sh); putV(o, HAND + s * 3, hand);
      if (a.elbow) putV(o, ELBOW + s * 3, a.elbow);
      else put(o, ELBOW + s * 3, (sh[0] + hand[0]) / 2, (sh[1] + hand[1]) / 2, (sh[2] + hand[2]) / 2);
    }
    size[out.count++] = J.k || scale;
  }

  // Someone known only by where they stand.
  function standIn(x, y, k) {
    const o = out.count * SLOTS * 3, at = (i, dx, dy, z) => put(o, i, x + dx * k, y + dy * k, z * k);
    at(PELVIS, 0, 0, 1); at(CHEST, 0, 0, 1.45); at(NECK, 0, 0, 1.62); at(HEAD, 0, 0, 1.82);
    for (let s = 0; s < 2; s++) {
      const g = s ? 1 : -1;
      at(HIP + s * 4, g * 0.11, 0, 0.97); at(KNEE + s * 4, g * 0.13, 0, 0.52); at(ANKLE + s * 4, g * 0.15, 0, 0.09); at(TOE + s * 4, g * 0.15, 0.16, 0.04);
      at(SHOULDER + s * 3, g * 0.22, 0, 1.5); at(ELBOW + s * 3, g * 0.28, 0, 1.2); at(HAND + s * 3, g * 0.3, 0.05, 0.95);
    }
    size[out.count++] = k;
  }

  const shown = (it) => it && !it.hideBody && Number.isFinite(it.J && it.J.pelvis ? it.J.pelvis[0] + it.J.pelvis[1] : it.x + it.y);

  // Fills `pts` and `size` for everyone drawn. `scene` may be null.
  out.gather = (items, scale, scene) => {
    out.count = 0;
    if (!items || !items.length) return 0;
    let listed = 0;
    for (const it of items) if (shown(it)) listed++;
    if (!listed) return 0;
    const group = scene && scene.children ? find(scene) : null;
    if (group && group.visible && group.parent.visible) {
      for (const root of group.children) {
        if (!root.visible || out.count >= most) continue;
        const rig = rigOf(root);
        if (rig) fromBones(root, rig);
      }
    }
    const boned = out.count;
    if (boned >= listed) return boned;
    for (const it of items) {
      if (out.count >= most) break;
      if (!shown(it)) continue;
      const J = it.J && it.J.pelvis ? it.J : null, x = J ? J.pelvis[0] : it.x, y = J ? J.pelvis[1] : it.y;
      let has = false;
      for (let i = 0; i < boned && !has; i++) {
        const o = i * SLOTS * 3, r = 1.5 * size[i];
        has = Math.abs(pts[o] - x) < r && Math.abs(pts[o + 1] - y) < r;
      }
      if (has) continue;
      if (J) fromJoints(J, scale); else standIn(x, y, scale);
    }
    return out.count;
  };
  return out;
}
