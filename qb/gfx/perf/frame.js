// Keeping the work of each frame small.

// On a dense display the best level draws a little under full size. At
// 1.5 pixels or more per CSS pixel the difference hardly shows, and a
// tenth off each side saves about a tenth of a frame. Pictures up to
// `from` pixels keep every pixel; larger ones give up what passes that,
// down to `least` of each side.
export const DENSE = { from: 2.3e6, least: 0.9 };

// The share of each side that level `L` draws for a w x h window at
// `ratio` pixels per CSS pixel. The best level never drops under one
// pixel per CSS pixel. Lower levels keep their own share.
export function drawnScale(L, w, h, ratio) {
  if (L.lean) return leanScale(L, w, h, ratio);
  if (L.level !== 0 || !(ratio > 1)) return L.scale;
  const pixels = w * h * ratio * ratio;
  if (!(pixels > DENSE.from)) return L.scale;
  return Math.min(L.scale, Math.max(DENSE.least, 1 / ratio, Math.sqrt(DENSE.from / pixels)));
}

// The lighter picture (weight.lean). On a dense display its best level
// keeps `keep` of each side the full picture draws, but no fewer than
// `floor` pixels per CSS pixel, and no more than `most` pixels unless
// that would go under one per CSS pixel. A 1x display keeps its size.
export const LEAN = { keep: 0.8, floor: 1.1, most: 2.4e6 };

const fullScale = (L, w, h, ratio) => drawnScale({ level: L.level, scale: L.scale }, w, h, ratio);

// The share of each side a lighter level draws. `L.lean.step` is its
// share of the lighter best level's side; `L.scale` caps it at what the
// full picture's level draws.
export function leanScale(L, w, h, ratio) {
  if (!(w > 0 && h > 0 && ratio > 0)) return Math.min(L.scale, L.lean.step);
  const today = fullScale({ level: 0, scale: 1 }, w, h, ratio) * ratio;
  let per = today;
  if (ratio > 1) {
    per = Math.max(today * LEAN.keep, Math.min(today, LEAN.floor));
    per = Math.min(per, Math.max(1, Math.sqrt(LEAN.most / (w * h))));
  }
  return Math.min(L.scale, (per / ratio) * L.lean.step);
}

// How much of the full picture's detail `k` keeps, for sharpening: on a
// dense display against its best level, elsewhere against this level.
export const keptShare = (L, k, w, h, ratio) => k / fullScale(ratio > 1 ? { level: 0, scale: 1 } : L, w, h, ratio);

// Calls this module takes in a world's life (hooks.js lists them).
export function hooks() {
  return {};
}
