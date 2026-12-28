// The rhythm bar's geometry, in shares of the bar (0 to 1): each beat's band
// from the snap's own rhythm window (state.knobs: the book's, 0.15 s either
// side in McCarthy's), the window the card and the no-pick rule read, and
// where "late" starts. The bar spans the drop to 1.3 s past its last beat.
export function rhythmBar(s) {
  const span = s.lastBeat + 1.3;
  const w = s.knobs.rhythmWidth;
  return {
    span,
    bands: s.beats.map((b, i) => ({ left: (b - w) / span, width: (2 * w) / span, at: b / span, label: i === 0 ? "plant" : `beat ${i + 1}` })),
    late: (s.lastBeat + w + 0.35) / span,
  };
}
