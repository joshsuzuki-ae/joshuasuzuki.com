// How the world keeps up with a game between frames. No drawing here, so
// it can be tested alone.

// What the world is built for. Another value means building again.
export const buildKey = (theme, look) => `${theme.key}|${theme.road ? 1 : 0}|${look}`;

const boardOf = (s) => (s.board && s.board.main ? `${s.board.top || ""}|${s.board.main}|${s.board.sub || ""}|${s.board.key || ""}` : "");
export const DEFAULT_SNAP = Object.freeze({ los: 35, togo: 10, down: 1 });

// A copy of what the sideline and the boards read from a snap.
export function spotOf(s) {
  const o = s || DEFAULT_SNAP;
  return { los: Number.isFinite(o.los) ? o.los : DEFAULT_SNAP.los, togo: Number.isFinite(o.togo) ? o.togo : DEFAULT_SNAP.togo, down: o.down || 1, ballX: o.ballX, board: o.board ? { ...o.board } : null };
}
const hasPlayers = (s) => !!(s && s.offense && s.offense.length);

// Follows the snap being drawn.
//   crew(spot)   a string that changes only when the chain crew does
// Returns null when nothing changed, else { spot, moved, board, crew, fresh }:
// whether the spot or the board changed, the crew moved, or a new snap began.
export function createFollower(first, crew = (s) => `${s.los}|${s.togo}|${s.down}`) {
  let at = spotOf(first), said = boardOf(at), stands = crew(at), play = null;
  return (s) => {
    const los = Number.isFinite(s.los) ? s.los : at.los, togo = Number.isFinite(s.togo) ? s.togo : at.togo, down = s.down || 1;
    const moved = los !== at.los || togo !== at.togo || down !== at.down || (s.ballX !== at.ballX && s.ballX !== undefined);
    const now = boardOf(s), board = now !== said;
    let fresh = false;
    if (hasPlayers(s) && s.offense !== play) { fresh = play !== null; play = s.offense; }
    if (!moved && !board && !fresh) return null;
    at = { los, togo, down, ballX: s.ballX ?? at.ballX, board: now ? { ...s.board } : null };
    said = now;
    const c = crew(at), shifted = c !== stands;
    stands = c;
    return { spot: at, moved, board, crew: shifted, fresh };
  };
}

// What follow() reads of a frame: `frame.board`, when given, stands in
// for the state's own.
export const boardFrame = (f) => (f.board ? { los: f.state.los, togo: f.state.togo, down: f.state.down, ballX: f.state.ballX, offense: f.state.offense, board: f.board } : f.state);

export const RESTING_CHEER = 0.12;
// How far the crowd is up, 0 to 1. `cheer` is the game's own, and as in
// today's renderer lifts the crowd above 0.25. `won` ("O", "D" or null)
// lifts it when the home side has just scored or taken the ball.
export function crowdCheer({ cheer = 0, won = null, road = false, cheers = true }) {
  let k = cheers && cheer > 0.25 ? Math.min(1, cheer) : RESTING_CHEER;
  if (won && (won === "O") !== !!road) k = Math.max(k, 0.85);
  return k;
}

// Loads each named thing once, keeps what arrived, and asks again only
// for what failed.
export function createStore(loaders) {
  const held = new Map();
  const get = (name) => {
    if (!held.has(name)) {
      const p = Promise.resolve().then(loaders[name]);
      held.set(name, p);
      p.catch(() => { if (held.get(name) === p) held.delete(name); });
    }
    return held.get(name);
  };
  // drop(): lets go of all that was loaded.
  return { get, all: () => Promise.all(Object.keys(loaders).map(get)), drop: () => held.clear() };
}

// One built thing at a time per key. Asking for the key in hand returns
// the same promise. Asking for another cancels a build under way; builds
// never overlap, since they share a scene.
//   build(key, args, alive) -> Promise<thing>; `alive()` turns false when
//   the result is no longer wanted
//   free(thing)
export function createHolder({ build, free, now = () => performance.now() }) {
  let want = null, thing = null, chain = Promise.resolve(), closed = false;
  const state = { ready: false, error: "", loadMs: 0 };
  const clear = () => {
    if (thing) { const t = thing; thing = null; free(t); }
    state.ready = false;
  };
  function start(job) {
    const t0 = now();
    state.error = "";
    job.done = chain.then(async () => {
      const alive = () => !closed && want === job;
      if (!alive()) return null;
      try {
        const t = await build(job.key, job.args, alive);
        if (!alive()) { if (t) free(t); return null; }
        thing = t;
        state.ready = true;
        state.loadMs = now() - t0;
        return t;
      } catch (e) {
        if (!alive()) return null;
        state.error = String((e && e.message) || e);
        throw e;
      }
    });
    chain = job.done.catch(() => {});
    return job.done;
  }
  return {
    state,
    get thing() { return thing; },
    get key() { return want ? want.key : null; },
    need(key, args) {
      if (want && want.key === key) return want.done;
      clear();
      want = { key, args };
      return start(want);
    },
    retry() {
      if (!want || !state.error || closed) return want ? want.done : null;
      return start(want);
    },
    close() {
      closed = true;
      clear();
      want = null;
      // A build under way frees its own result; what it shares waits for it.
      return chain;
    },
  };
}

// three.js only logs a shader that failed to compile or link and goes on
// drawing without its objects. This keeps the first such failure for the
// life of the renderer, so that a build or a draw can throw it and the
// host can fall back. Set it up before anything is drawn.
//   check()    throws once a program in use has failed
//   settle()   the same, after finding out about every program begun so
//              far, used or not: three.js finds out at a program's first use
export function watchShaders(renderer) {
  let failed = null;
  renderer.debug.checkShaderErrors = true;
  // Called from inside renderer.render(), so nothing is thrown here.
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    if (failed || gl.isContextLost()) return;
    const own = renderer.info.programs.find((p) => p.program === program) || {};
    const log = [gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment), gl.getProgramInfoLog(program)].map((l) => String(l || "").trim()).find(Boolean) || "";
    const what = [own.name, own.type].filter(Boolean).join(", ") || "unnamed";
    failed = `gfx: a shader failed to compile (${what})${log ? `: ${log.slice(0, 300).replace(/\s+/g, " ")}` : ""}`;
  };
  const check = () => { if (failed) throw new Error(failed); };
  return {
    check,
    settle() {
      for (const p of renderer.info.programs) if (p.program) p.getUniforms();
      check();
    },
  };
}

// Frees what `root` draws with. Textures in `keep` stay.
export function disposeTree(root, keep = new Set()) {
  const seen = new Set();
  const drop = (x) => {
    if (!x || seen.has(x) || keep.has(x)) return;
    seen.add(x);
    x.dispose();
  };
  root.traverse((o) => {
    if (o.geometry) drop(o.geometry);
    if (o.skeleton) drop(o.skeleton);
    if (o.isInstancedMesh) drop(o);
    for (const m of [].concat(o.material || [])) {
      for (const v of Object.values(m)) if (v && v.isTexture) drop(v);
      drop(m);
    }
  });
  root.removeFromParent();
}

// Calls visit(value) for every object reachable inside loaded data, each
// once. visit() returns false to leave out what lies inside that one.
// Arrays, buffers, images and the like are passed over.
export function walkData(data, visit, depth = 32, seen = new Set()) {
  const todo = [[data, depth]];
  while (todo.length) {
    const [d, left] = todo.pop();
    if (!d || typeof d !== "object" || seen.has(d) || ArrayBuffer.isView(d) || d instanceof ArrayBuffer) continue;
    if (d.nodeType || d.isVector2 || d.isVector3 || d.isVector4 || d.isMatrix3 || d.isMatrix4 || d.isColor || d.isQuaternion || d.isEuler || d instanceof Promise) continue;
    if (typeof Blob === "function" && d instanceof Blob) continue;
    if (typeof ImageBitmap === "function" && d instanceof ImageBitmap) continue;
    if (Array.isArray(d) && d.length > 64 && typeof d[0] !== "object") continue;
    if (d.isWebGLRenderer || d.isWebGLRenderTarget || d.isScene) continue;
    seen.add(d);
    if (visit(d) === false || left <= 0) continue;
    const inside = d instanceof Map ? d.values() : d instanceof Set ? d : Array.isArray(d) ? d : d.isObject3D ? [d.children, d.material, d.geometry, d.userData] : Object.values(d);
    for (const v of inside) if (v && typeof v === "object") todo.push([v, left - 1]);
  }
}

// Every texture reachable inside loaded data.
export function texturesIn(data, out = new Set(), depth = 32, seen = new Set()) {
  walkData(data, (d) => {
    if (d.isTexture) { out.add(d); return false; }
    if (d.isBufferGeometry || d.isBufferAttribute || d.isInterleavedBuffer) return false;
  }, depth, seen);
  return out;
}
