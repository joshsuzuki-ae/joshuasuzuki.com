// Which struggles (`s.tackle`) the new renderer's players act out between
// contact and the whistle. Imports nothing, so that game flow, sound and
// cameras may ask cheaply.

export const idOf = (v) => (v && typeof v === "object" ? v.id : v);
export const manOf = (s, v) => { const id = idOf(v); return id !== undefined && id !== null && s.byId ? s.byId[id] || null : null; };

// The raw record when this snap has one that is drawn, else null. Decided
// from what is known at contact, so the answer holds through the whistle.
export function tackleOf(s) {
  const T = s && s.tackle;
  if (!T || typeof T !== "object" || !Number.isFinite(T.t0) || !s.byId || s.physics === 1) return null;
  const c = manOf(s, T.carrier), d = manOf(s, T.by);
  if (!c || !d || c === d) return null;
  const e = T.spot, y = e ? (Array.isArray(e) ? e[1] : e.y) : NaN;
  // Over the goal line he is running for, nobody is brought down.
  if (c.side === "D" ? y <= 0 : y >= 100) return null;
  return T;
}

// Whether the men in `s.tackle` are drawn going down before the whistle
// and lie on the ground at `s.tackle.t1`. False where the fall still
// begins at the whistle, or there is none.
export const drawnEarly = (s) => tackleOf(s) !== null;

// Who lies on the ground after the whistle. Where a result names nobody,
// the game guesses the nearest man; a drawn struggle knows who it was.
export function fallersOf(s, set) {
  if (!set || set.size !== 2) return set;
  const T = tackleOf(s);
  if (!T) return set;
  const c = idOf(T.carrier), d = idOf(T.by);
  return set.has(c) && !set.has(d) ? new Set([c, d]) : set;
}
