// While a game holds a still picture (a menu, a pause), what drawing
// needs is let go. The picture is copied to a plain 2D canvas laid over
// the WebGL one, which shrinks to a pixel so the browser returns the
// buffers it keeps for frames in flight. The next frame brings them back.
//
// The host says when it rests: `weight.resting()` is true while it means
// to leave the picture as it is, and "soon" when that may come about
// without another frame. Without that nothing here runs. `weight.rest`
// is the rest of the world now drawing, which the host may call ahead()
// or end() on.

export const REST = Object.freeze({
  after: 1200, // ms without a frame before letting go
  most: 9600, // longest wait, reached when rests keep being cut short
  brief: 5000, // a rest cut shorter than this, the host still resting, doubles the next wait
  run: 120, // frames in a row after which the wait is short again
  asks: 5, // times "soon" is asked again
  ahead: 4000, // ms things brought back early wait for a frame
  poll: 30, // ms between looks at whether the GPU has drawn the copied frame
  polls: 40,
});

const shrunk = (c) => c.width === 1 && c.height === 1;

// Whether `canvas` sits in a page where a still can lie over it.
export const canRest = (canvas, weight) => !!weight && typeof weight.resting === "function" && !!canvas && !!canvas.ownerDocument && typeof canvas.after === "function";

// Remembers where a camera stood and how it saw.
export function keepView() {
  const seen = new Float64Array(32);
  return {
    keep(c) { seen.set(c.matrixWorld.elements); seen.set(c.projectionMatrix.elements, 16); },
    same(c) {
      const a = c.matrixWorld.elements, b = c.projectionMatrix.elements;
      for (let i = 0; i < 16; i++) if (seen[i] !== a[i] || seen[16 + i] !== b[i]) return false;
      return true;
    },
  };
}

// Marks the work sent to `gl` so far. Returns { done(), end() }, or null
// where that can't be told.
export function fenceOf(gl) {
  const f = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
  if (!f) return null;
  gl.flush();
  return { done: () => gl.getSyncParameter(f, gl.SYNC_STATUS) === gl.SIGNALED, end: () => gl.deleteSync(f) };
}

// canvas        the WebGL canvas
// resting()     whether the host holds its picture
// redraw()      draws the last frame again, unchanged; false if it can't
// release()     lets go of whatever else only drawing needs
// lost()        whether the WebGL context is gone
// flush()       sends what was asked of the GPU
// fence()       see fenceOf()
export function createRest({ canvas, resting, redraw, release = () => {}, lost = () => false, flush = () => {}, fence = () => null, now = () => performance.now(), later = (fn, ms) => setTimeout(fn, ms), cancel = (t) => clearTimeout(t) }) {
  let timer = 0, last = 0, wait = REST.after, since = 0, run = 0, asked = 0;
  let still = null, w = 0, h = 0, held = false, early = false, tried = false, fresh = false, off = false;
  let mark = null, polls = 0;

  const arm = (ms, fn = check) => { if (!timer && !off) timer = later(fn, ms); };
  const disarm = () => {
    if (timer) cancel(timer);
    timer = 0;
    if (mark) mark.end();
    mark = null;
  };

  function grow() {
    if (!w) return;
    // (Whoever resized the canvas meanwhile knows its size better.)
    if (shrunk(canvas)) { canvas.width = w; canvas.height = h; }
    w = h = 0;
  }
  function drop() {
    if (!still) return;
    const s = still;
    still = null;
    s.remove();
    s.width = s.height = 0;
  }

  function copy() {
    const s = canvas.ownerDocument.createElement("canvas");
    s.width = canvas.width; s.height = canvas.height;
    const g = s.getContext("2d", { alpha: false });
    if (!g) return null;
    g.drawImage(canvas, 0, 0);
    s.setAttribute("aria-hidden", "true");
    s.setAttribute("data-still", "");
    const st = s.style;
    st.position = "absolute"; st.left = "0"; st.top = "0"; st.width = "100%"; st.height = "100%"; st.pointerEvents = "none";
    // A still the browser emptied gives way to the picture drawn again.
    s.addEventListener("contextlost", () => { if (still === s) { give(); drop(); } });
    return s;
  }

  // Back to the WebGL canvas for good, without waiting for the host's
  // next frame. A picture that can't be drawn again stays up until then.
  function give() {
    off = true;
    disarm();
    grow();
    held = early = false;
    if (!still) return;
    let drawn = false;
    try { drawn = fresh && !lost() && redraw() !== false; } catch { drawn = true; /* the next frame draws */ }
    if (drawn || lost()) drop();
  }

  function letGo() {
    w = canvas.width; h = canvas.height;
    canvas.width = 1; canvas.height = 1;
    try { release(); flush(); } catch { give(); }
  }

  // Resizing a canvas waits for the GPU to finish what it was sent, so
  // the wait is spent off the main thread.
  function settle() {
    timer = 0;
    if (lost()) return disarm();
    if (!mark.done() && ++polls < REST.polls) return arm(REST.poll, settle);
    disarm();
    if (resting() === true) letGo();
    else { early = true; last = now(); arm(REST.ahead); }
  }

  function rest() {
    if (!fresh || canvas.isConnected === false || lost() || canvas.width < 2 || canvas.height < 2) return;
    try {
      if (redraw() === false) { fresh = false; return; }
      still = copy();
    } catch {
      give();
      return;
    }
    if (!still) { off = true; return; }
    canvas.after(still);
    held = true;
    tried = false;
    since = now();
    run = polls = 0;
    mark = fence();
    if (mark) arm(REST.poll, settle); else letGo();
  }

  function check() {
    timer = 0;
    if (off || !fresh) return;
    if (held && !early) return;
    const left = last + (early ? REST.ahead : wait) - now();
    if (left > 1) return arm(left);
    const r = resting();
    if (early) {
      // Nobody came. The still up is still the picture.
      if (r === true && !lost()) { early = false; letGo(); }
      return;
    }
    if (r === "soon") { if (asked++ < REST.asks) { last = now(); arm(wait); } } else if (r) rest();
  }

  function wake() {
    if (!held) return;
    held = early = false;
    disarm();
    wait = now() - since < REST.brief && resting() ? Math.min(REST.most, wait * 2) : REST.after;
  }

  return {
    get resting() { return held; },
    get wait() { return wait; },
    // Before a frame is drawn. The still stays up until it has been.
    before() { if (w) grow(); },
    // After a frame was drawn.
    drew() {
      if (still) drop();
      if (off) return;
      if (held) wake();
      fresh = true;
      asked = 0;
      last = now();
      if (wait > REST.after && ++run >= REST.run) wait = REST.after;
      arm(wait);
    },
    // A frame is likely soon: bring things back behind the still, once
    // in a rest.
    ahead() {
      if (!held || tried || off || lost()) return;
      tried = early = true;
      disarm();
      last = now();
      arm(REST.ahead);
      if (!w) return; // nothing was let go yet
      grow();
      try { redraw(); flush(); } catch { give(); }
    },
    // The scene or its size changed since the last frame, so that frame
    // can't be drawn again as it was. A still already shown stays.
    stale() { fresh = false; wake(); grow(); disarm(); },
    // The host takes the canvas back for good.
    end: give,
    // The context went. Nothing more is drawn here.
    gone() { off = true; disarm(); fresh = held = early = false; drop(); },
    dispose() { off = true; disarm(); fresh = held = early = false; grow(); drop(); },
  };
}

// A rest for `canvas` that answers to `weight`, until dispose().
export function restFor(weight, o) {
  const rest = createRest(o);
  const stop = weight.on ? weight.on(() => rest.stale()) : () => {};
  const dispose = rest.dispose;
  weight.rest = rest;
  rest.dispose = () => {
    stop();
    if (weight.rest === rest) weight.rest = null;
    dispose();
  };
  return rest;
}

// The same for the standard renderer's scene (scene.js).
export function restScene(scene, canvas, weight) {
  if (!canRest(canvas, weight)) return null;
  const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
  if (!gl) return null;
  const { render, resize, setQuality, dispose } = scene;
  const view = keepView();
  let eye = null;
  const rest = restFor(weight, {
    canvas,
    resting: () => weight.resting(),
    redraw: () => { if (!eye || !view.same(eye)) return false; render.call(scene, eye); return true; },
    lost: () => gl.isContextLost(),
    flush: () => gl.flush(),
    fence: () => fenceOf(gl),
  });
  canvas.addEventListener("webglcontextlost", rest.gone);
  scene.render = (camera) => {
    rest.before();
    render.call(scene, camera);
    eye = camera;
    view.keep(camera);
    rest.drew();
  };
  scene.resize = (w, h, r) => { rest.stale(); resize.call(scene, w, h, r); };
  scene.setQuality = (i) => { rest.stale(); setQuality.call(scene, i); };
  scene.dispose = () => { canvas.removeEventListener("webglcontextlost", rest.gone); rest.dispose(); eye = null; dispose.call(scene); };
  return rest;
}
