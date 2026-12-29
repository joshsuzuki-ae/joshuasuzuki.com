// Drives the runtime from a recorded snap (10 channels per player).
import { createAnimator } from "../animator.js";

export const scaleFor = (pos) => (pos === "QB" ? 1.01 : pos === "OL" || pos === "DL" || pos === "EDGE" ? 1.05 : 0.98);

export function createReplay(lib, snap, P, opts = {}, only = null) {
  const ids = only ? [].concat(only) : snap.players.map((_, i) => i), fc = opts.rawFace ? 9 : 4;
  let f = 0;
  const rows = ids.map((j) => {
    const a = createAnimator(lib, { ...opts, scale: scaleFor(snap.players[j].pos), seed: j + 1 + (snap.setup?.seed || 0) % 97 });
    const inp = { x: 0, y: 0, vx: 0, vy: 0, face: 0, flags: 0, ahead: null };
    if (opts.ahead) inp.ahead = (t, o) => { const k = (Math.min(snap.frames - 1, f + Math.round(t * 60)) * 22 + j) * 10; o[0] = P[k]; o[1] = P[k + 1]; o[2] = P[k + fc]; };
    return { j, a, inp };
  });
  const R = {
    rows, animators: rows.map((r) => r.a),
    fill(i) {
      f = i;
      for (const { j, inp } of rows) { const k = (i * 22 + j) * 10; inp.x = P[k]; inp.y = P[k + 1]; inp.vx = P[k + 2]; inp.vy = P[k + 3]; inp.face = P[k + fc]; inp.flags = P[k + 5] & 59; }
    },
    run() { for (const r of rows) r.a.update(r.inp, f ? 1 / 60 : 0); },
    step(i) { R.fill(i); R.run(); return R.animators; },
  };
  return R;
}
