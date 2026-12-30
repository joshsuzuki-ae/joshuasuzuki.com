// Leaves out the upload of a float table that holds what it held when it
// last went up. Tables such as the players' palette and the sideline's
// are marked changed each frame, though at times nothing in them moved.
//
// Each upload costs about the same whatever its size, so a table that
// did change goes up whole, in one call. This sits where three.js hands
// a table to WebGL, so whoever writes the table needs no change.

const LEAST = 1024;   // texels; smaller tables always go up
const MOST = 1 << 15; // texels; larger ones are not kept twice
const MISSES = 4;     // changes in a row after which comparing rests
const REST = 60;      // uploads left uncompared then

// The index of the first value that differs, looking at `hint` first,
// or -1.
export function differs(now, was, hint = 0) {
  if (now[hint] !== was[hint]) return hint;
  for (let i = 0, n = now.length; i < n; i++) if (now[i] !== was[i]) return i;
  return -1;
}

export function createUploads(renderer) {
  const state = renderer && renderer.state, gl = renderer && renderer.getContext && renderer.getContext();
  const names = ["bindTexture", "activeTexture", "unbindTexture", "reset", "texStorage2D", "texSubImage2D", "pixelStorei"];
  if (!state || !gl || names.some((k) => typeof state[k] !== "function")) return null;
  const was = Object.fromEntries(names.map((k) => [k, state[k]]));
  const bound = new Map(), spared = new WeakSet();
  let slot = -1, kept = new WeakMap(), on = true, broken = false, bytes = 0;
  let flip = false, pre = false, rowLen = 0, skipX = 0, skipY = 0;
  const stats = { sent: 0, skipped: 0 };
  const forget = () => { kept = new WeakMap(); bytes = 0; };

  // Whether this upload of `data` to `tex` would change nothing.
  function idle(tex, data, w, h) {
    let K = kept.get(tex);
    if (!K || K.w !== w || K.h !== h) {
      // Most tables go up once; a copy is kept from the second time on.
      if (K && K.was) bytes -= K.was.byteLength;
      kept.set(tex, { w, h, now: null, was: null, data: null, stale: true, hint: 0, misses: 0, rest: 0 });
      return false;
    }
    if (K.rest > 0) { K.rest--; return false; }
    if (K.data !== data) { K.data = data; K.now = new Int32Array(data.buffer, data.byteOffset, data.length); }
    if (K.stale) {
      K.stale = false;
      if (K.was) K.was.set(K.now); else { K.was = K.now.slice(); bytes += K.was.byteLength; }
      return false;
    }
    const i = differs(K.now, K.was, K.hint);
    if (i < 0) { K.misses = 0; return true; }
    K.hint = i;
    if (++K.misses >= MISSES) { K.misses = MISSES - 1; K.rest = REST; K.stale = true; } else K.was.set(K.now);
    return false;
  }

  function sub(target, level, x, y, w, h, format, type, data) {
    if (!on || broken) return was.texSubImage2D.apply(state, arguments);
    const tex = bound.get(slot);
    if (!tex) { forget(); return was.texSubImage2D.apply(state, arguments); }
    const texels = w * h;
    if (arguments.length !== 9 || type !== gl.FLOAT || format !== gl.RGBA || target !== gl.TEXTURE_2D || level !== 0 || x !== 0 || y !== 0 ||
        flip || pre || rowLen || skipX || skipY || texels < LEAST || texels > MOST || !(data instanceof Float32Array) || data.length !== texels * 4 || spared.has(data.buffer)) {
      const K = kept.get(tex);
      if (K) K.stale = true;
      return was.texSubImage2D.apply(state, arguments);
    }
    try {
      if (idle(tex, data, w, h)) { stats.skipped++; return; }
    } catch (e) {
      broken = true; forget();
      console.warn("[gfx] submit: every table goes up again:", e);
    }
    stats.sent++;
    return was.texSubImage2D(target, level, x, y, w, h, format, type, data);
  }

  const mine = {
    bindTexture(type, tex, s) {
      if (s === undefined) { bound.clear(); slot = -1; } else { bound.set(s, type === gl.TEXTURE_2D ? tex : null); slot = s; }
      return was.bindTexture(type, tex, s);
    },
    activeTexture(s) { slot = s === undefined ? -1 : s; return was.activeTexture(s); },
    unbindTexture() { bound.delete(slot); return was.unbindTexture(); },
    reset() { bound.clear(); slot = -1; return was.reset(); },
    texStorage2D(target, levels, format, w, h) {
      const t = bound.get(slot), K = t && kept.get(t);
      if (K) K.stale = true;
      return was.texStorage2D(target, levels, format, w, h);
    },
    texSubImage2D: sub,
    // three.js notes these just before it uploads.
    pixelStorei(name, v) {
      if (name === gl.UNPACK_FLIP_Y_WEBGL) flip = !!v;
      else if (name === gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) pre = !!v;
      else if (name === gl.UNPACK_ROW_LENGTH) rowLen = v;
      else if (name === gl.UNPACK_SKIP_PIXELS) skipX = v;
      else if (name === gl.UNPACK_SKIP_ROWS) skipY = v;
      return was.pixelStorei(name, v);
    },
  };
  for (const k of names) state[k] = mine[k];
  return {
    stats,
    get on() { return on; },
    set on(v) { if (!!v !== on) { on = !!v; forget(); } },
    get bytes() { return bytes; },
    // Leaves alone the uploads from `buffer`, whose writer compares already.
    spare(buffer) { spared.add(buffer); },
    dispose() {
      on = false; forget(); bound.clear();
      for (const k of names) if (state[k] === mine[k]) state[k] = was[k];
    },
  };
}
