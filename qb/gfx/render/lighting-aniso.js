// Holds the anisotropic filtering of every texture of one context to
// `most` taps while capped, and gives it back when not. It acts where
// three.js hands the value to WebGL, so textures uploaded or redrawn
// later are held too, and none has to be uploaded again: many have let
// go of their pixels by then.

const ANISO = 0x84fe; // TEXTURE_MAX_ANISOTROPY_EXT
const BOUND = { 0x0de1: 0x8069, 0x8c1a: 0x8c1d, 0x8513: 0x8514, 0x806f: 0x806a }; // target: what is bound to it

// Null where no texture can ask for more than `most`.
export function createAnisoCap(renderer, most, top) {
  const gl = renderer && renderer.getContext && renderer.getContext();
  if (!(top > most) || !gl || !renderer.state || typeof gl.texParameterf !== "function") return null;
  const set = gl.texParameterf, own = Object.hasOwn(gl, "texParameterf");
  const held = new Map(); // WebGL texture: [target, taps asked for]
  let on = false, gone = false;
  const wrap = function (target, name, v) {
    if (name !== ANISO || gone) return set.call(gl, target, name, v);
    const t = BOUND[target] ? gl.getParameter(BOUND[target]) : null;
    if (t && v > most) held.set(t, [target, v]);
    else if (t) held.delete(t);
    return set.call(gl, target, name, on && t ? Math.min(v, most) : v);
  };
  gl.texParameterf = wrap;
  return {
    get on() { return on; },
    get count() { return held.size; },
    set(v) {
      v = !!v;
      if (v === on || gone) return;
      on = v;
      if (gl.isContextLost()) return;
      for (const [t, [target, asked]] of held) {
        if (!gl.isTexture(t)) { held.delete(t); continue; }
        renderer.state.bindTexture(target, t);
        set.call(gl, target, ANISO, on ? most : asked);
        renderer.state.unbindTexture();
      }
    },
    dispose() {
      gone = true; held.clear();
      if (gl.texParameterf !== wrap) return;
      if (own) gl.texParameterf = set; else delete gl.texParameterf;
    },
  };
}
