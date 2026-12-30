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
  if (L.level !== 0 || !(ratio > 1)) return L.scale;
  const pixels = w * h * ratio * ratio;
  if (!(pixels > DENSE.from)) return L.scale;
  return Math.min(L.scale, Math.max(DENSE.least, 1 / ratio, Math.sqrt(DENSE.from / pixels)));
}

// Calls this module takes in a world's life (hooks.js lists them).
export function hooks() {
  return {};
}
