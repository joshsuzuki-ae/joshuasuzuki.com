import * as THREE from "./vendor/three.module.min.js";

// A browser finishes a shader only once something is drawn with it, and that
// can hold a frame up long enough to see. What a play brings in partway (a
// man the passer has lost sight of, the streak behind a throw) is drawn ahead
// of it by this, shrunk to a point, so it covers no pixel. That goes on until
// the play has brought it in, not for one frame: while the browser is still
// compiling the rest of a scene, it can throw away what it finished for a
// first draw and do it over.

const POINT = new THREE.Sphere(new THREE.Vector3(), 0);
const missing = (o) => !o.visible || o.geometry.drawRange.count === 0 || (o.isInstancedMesh && o.count === 0);

// groups: what a play brings in, each a group of meshes that is hidden, or
// has meshes that are, while there is nothing of it to see.
export function createFirstDraws(groups) {
  const all = groups.map((group) => ({ group, meshes: group.children.filter((o) => o.isMesh).map((mesh) => ({ mesh, matrix: new THREE.Matrix4() })), shown: true }));
  let waiting = [];
  const added = [];
  let turn = 1;
  return {
    // Everything has new shaders: the first frame, and new lights.
    again() {
      waiting = all;
    },
    // Before a frame, once everything is as it will be drawn in it.
    before() {
      if (!waiting.length) return;
      waiting = waiting.filter(({ group, meshes }) => !group.visible || meshes.some((m) => missing(m.mesh)));
      turn = -turn;
      for (const w of waiting) {
        w.shown = w.group.visible;
        w.group.visible = true;
        for (const [i, m] of w.meshes.entries()) {
          const o = m.mesh;
          if (w.shown && !missing(o)) continue;
          Object.assign(m, { visible: o.visible, culled: o.frustumCulled, auto: o.matrixAutoUpdate, count: o.count, range: o.geometry.drawRange.count, order: o.renderOrder, sphere: o.boundingSphere, sphereOf: o.geometry.boundingSphere });
          m.matrix.copy(o.matrix);
          o.visible = true;
          o.frustumCulled = false;
          o.matrixAutoUpdate = false;
          o.matrix.makeScale(0, 0, 0);
          o.matrixWorldNeedsUpdate = true;
          o.geometry.setDrawRange(0, 3);
          // (What was drawn right before a mesh can be part of what a browser
          // finishes for it: from the first to the last, then back.)
          o.renderOrder += (turn * i) / 100;
          // (Where a mesh is, which orders the see-through ones, is measured
          // the first time it is drawn and kept: that isn't to be here.)
          o.geometry.boundingSphere = POINT;
          if (o.isInstancedMesh) {
            o.count = 1;
            o.boundingSphere = POINT;
          }
          added.push(m);
        }
      }
    },
    // After it: everything is as it was.
    after() {
      if (!waiting.length) return;
      while (added.length) {
        const m = added.pop();
        const o = m.mesh;
        o.visible = m.visible;
        o.frustumCulled = m.culled;
        o.matrixAutoUpdate = m.auto;
        o.matrix.copy(m.matrix);
        o.matrixWorldNeedsUpdate = true;
        o.renderOrder = m.order;
        o.geometry.setDrawRange(0, m.range);
        o.geometry.boundingSphere = m.sphereOf;
        if (o.isInstancedMesh) {
          o.count = m.count;
          o.boundingSphere = m.sphere;
        }
      }
      for (const w of waiting) w.group.visible = w.shown;
    },
  };
}
