// What the modules in pieces/ may add to or change in the players.
// Every field of a piece but `name` is optional. Pieces import helpers
// from ./util.js and never from dress.js, material.js or squad.js.
//
// Shader (material.js holds the blocks and the points):
//   tune: { sun: 0.9 }            changes constants of material.js's K
//   finish: { skin: 1.2 }         changes constants of util.js's FINISH
//   blocks: { name: (c, was) => glsl }   replaces a named block
//   add: { point: (c) => glsl }   adds code at a named point
//   shared(c) -> uniforms         once per squad
//   uniforms(c) -> uniforms       once per player
//   texels: n                     n texels of each player's palette row,
//                                 from texel c.at[name]; read in GLSL with
//                                 plData(c.at[name] + i)
//   maps(pack) -> { name: texture }   made once when the pack loads
//   shade(o, c)                   edits the options given to light.shade
//   compile(sh, c)                edits sh.vertexShader / sh.fragmentShader
//                                 before light.shade adds the players' code;
//                                 edit that code in shade()
//   visor(params, o, c)           edits the visor's material
//   c is { head, maps, wx, light, K, at, theme, f }.
//
// Looks (dress.js):
//   kit(colors, uni, team)        edits one side's colors by slot
//   body(head, group, build, was) -> body name
//   look(L, c)                    edits a look; c is { head, p, uni, build,
//                                 cold, colors, others, seed, roll, have,
//                                 B, wear(name), drop(name) }
//   paint(row, m, L, c)           edits one material's 16 floats;
//                                 c is { head, tint, colorOf }
//
// Squad (squad.js):
//   detail(DETAIL)                edits the detail table
//   swap(head, key, level, was) -> key   another piece at one level
//   pick(man, me, c, was) -> lod  c is { Q, full, mid, tall, level }
//   squad(c) -> { make(me, man), wear(me, man, dt, snap, moved),
//                 show(me, lod), drop(me), update(list), quality(level) }
//     c is { head, pack, maps, theme, light, wx, group, mats, kits, cold,
//            D (driver indices), at, men, pal, data(me, i) -> offset in
//            c.pal of texel i, touch() after writing pal, level(), ball() }.
//     In tests c.theme may be null and image maps may be missing.
//     me is squad.js's record: look, u (uniforms), bones, main, has, ...
import { PIECES } from "./pieces/index.js";
import { FINISH } from "./util.js";

for (const p of PIECES) if (p.finish) Object.assign(FINISH, p.finish);

export const hooked = (k) => PIECES.filter((p) => p[k]);
export function call(k, ...a) { for (const p of PIECES) if (p[k]) p[k](...a); }
export function chain(k, v, ...a) { for (const p of PIECES) if (p[k]) { const r = p[k](...a, v); if (r != null) v = r; } return v; }
export function merged(k, ...a) { const o = {}; for (const p of PIECES) if (p[k]) Object.assign(o, typeof p[k] === "function" ? p[k](...a) : p[k]); return o; }

// Where each piece's own texels start in a palette row.
export function layout(head, perMat, fingers) {
  let at = Math.max(1, head.mats.length) * perMat;
  const o = { fingers: at };
  at += fingers;
  for (const p of PIECES) if (p.texels) { o[p.name] = at; at += p.texels; }
  o.width = at;
  return o;
}

// Applies pieces to named shader blocks.
export function blocks(c) {
  const swap = hooked("blocks"), more = hooked("add");
  const text = (v, was) => (typeof v === "function" ? v(c, was) : v);
  return {
    block(name, was) { let s = was; for (const p of swap) if (p.blocks[name] != null) s = text(p.blocks[name], s); return s; },
    add(point) { let s = ""; for (const p of more) if (p.add[point] != null) s += `\n${text(p.add[point])}\n`; return s; },
  };
}

// Blocks: digitPars numberPrep fine eyes skin face arm gear number sock
//   hair shade weave wet height snow lightBase sheen skinLight cavity occ
//   wetLight sway seat.
// Points, in order. Vertex: vPars, rest (plPos, objectNormal), shape
//   (after morphs), sway (before skinning), skinned (after), vMain.
//   Fragment: fPars, maps (pA, pB), prep (outside branches, for
//   derivatives), eyes, skin, face, arm, gear, number, sock, hair, shaded,
//   wet, color, surface, normal, snow, sheen, skinLight, cavity, light,
//   wetLight, lit (after the weather's light).
