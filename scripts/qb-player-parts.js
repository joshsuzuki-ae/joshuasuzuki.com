"use strict";

// What the players' tests look at on the modeled character (js/gameday/
// skinned.js). Everyone's far copy is one mesh, with his number printed into
// it, so one player is a run of it: partsOf() cuts his out.

// skinned: from createSkinned(); model: from parseModel(); id: the player's.
//   far: his part of each attribute, as { position, color, ... }, with
//     his bones counted from 0;
//   whole: his whole body's mesh, or null while he has none;
//   shows: { far, shadow, number, whole }, whether each is drawn;
//   bone(name): where a bone's joint is, [x, y, z];
//   matrices: his bones' matrices, 16 numbers each, as the graphics card
//     has them (from the bind pose to where he is).
function partsOf(skinned, model, id) {
  const place = skinned.placeOf(id);
  const named = (name) => skinned.group.getObjectByName(name);
  const cap = skinned.sheet.bones.length / skinned.bones;
  const cut = (mesh) => {
    const out = {};
    for (const [name, a] of Object.entries(mesh.geometry.attributes)) {
      const per = a.array.length / cap;
      out[name] = a.array.slice(place.n * per, (place.n + 1) * per);
    }
    out.skinIndex = out.skinIndex.map((j) => j - place.n * skinned.bones);
    return out;
  };
  // Drawn: his triangles are inside one of the runs the mesh draws.
  const drawn = (mesh, layer) => {
    if (!mesh || !skinned.group.visible || !mesh.visible || !(mesh.layers.mask & (1 << layer))) return false;
    const per = mesh.geometry.index.count / cap;
    return mesh.geometry.groups.some((g) => g.start <= place.n * per && g.start + g.count >= (place.n + 1) * per);
  };
  const names = model.head.bones.map((b) => b.name);
  return {
    far: cut(named("far bodies")),
    whole: place.near ? place.near.mesh : null,
    shows: {
      far: drawn(named("far bodies"), 0),
      shadow: drawn(named("body shadows"), 1),
      // Printed into whichever body of his is drawn.
      number: drawn(named("far bodies"), 0) || (!!place.near && skinned.group.visible && place.near.mesh.visible),
      whole: !!place.near && skinned.group.visible && place.near.mesh.visible,
    },
    matrices: place.bones,
    bone(name) {
      const i = names.indexOf(name);
      const [x, y, z] = model.head.bones[i].p;
      const m = place.bones.subarray(i * 16, i * 16 + 16);
      return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
    },
  };
}

module.exports = { partsOf };
