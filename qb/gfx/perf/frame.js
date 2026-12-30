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

// The lighter picture (weight.lean). On a dense display the best level
// keeps `keep` of each side the full picture draws, but no fewer than
// `floor` pixels per CSS pixel, and no more than `most` pixels unless
// that would go under `least` per CSS pixel. On a 1x display only
// pictures past `plainFrom` pixels give anything up, down to `plain`.
export const LEAN = { keep: 0.8, floor: 1.1, most: 2.4e6, least: 1, plain: 0.95, plainFrom: 1.8e6 };

// The share of each side a lighter level draws. `L.lean.step` is its
// share of the lighter best level's side; `L.scale` caps it at what the
// full picture's level draws.
export function leanScale(L, w, h, ratio) {
  const full = drawnScale({ level: 0, scale: 1 }, w, h, ratio);
  if (!(w > 0 && h > 0 && ratio > 0)) return Math.min(L.scale, full * L.lean.step);
  const area = w * h, today = full * ratio;
  let per;
  if (ratio > 1) {
    per = Math.max(today * LEAN.keep, Math.min(today, LEAN.floor));
    per = Math.min(per, Math.max(LEAN.least, Math.sqrt(LEAN.most / area)));
  } else {
    const pixels = area * today * today;
    per = pixels > LEAN.plainFrom ? today * Math.max(LEAN.plain, Math.sqrt(LEAN.plainFrom / pixels)) : today;
  }
  return Math.min(L.scale, (per / ratio) * L.lean.step);
}

// Calls this module takes in a world's life (hooks.js lists them).
export function hooks() {
  return {};
}
