// Which textures may be held block-compressed on the GPU. Loaders name
// theirs here; index.js does the work in worlds that ask for it. Anywhere
// else a mark changes nothing.

// ch: channels read (2, 3 or 4). weight: how much each channel's error
// counts. `kinds` limits the formats a texture accepts.
export const KINDS = {
  // Normals and shade of gear, color of skin.
  players: { ch: 3 },
  // Occlusion, roughness and two trims; normals, roughness and hair on skin.
  playerData: { ch: 4 },
  // Shade, skin and coverage of spectators.
  crowd: { ch: 3 },
  crowdMasks: { ch: 2 },
  crowdNormals: { ch: 2 },
  surfaces: { ch: 3 },
  signs: { ch: 3 },
  decals: { ch: 3 },
  props: { ch: 3 },
  cloth: { ch: 2 },
  // Left out: the turf's maps, whose contrast its shaders raise sixfold
  // and from which each blade takes its place; skies, whose smooth
  // slopes might band; and distance fields.
};

const marks = new WeakMap();

export function packable(t, kind) {
  if (t && KINDS[kind]) marks.set(t, kind);
  return t;
}
export const markOf = (t) => (t && marks.get(t)) || null;
