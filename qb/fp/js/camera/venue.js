// The stadium the new renderer has built, as the replay cameras read it.

// `picture` is the page's picture. Returns { kind, bowl, home, banks } or
// null for the standard stadium and for one that names no venue.
const known = new WeakMap();
export function venueOf(picture) {
  const w = picture && picture.isNew && !picture.building && picture.world && picture.world.world;
  const parts = w && w.parts;
  const st = parts && parts.stadium;
  if (!st || typeof st.venue !== "string") return null;
  let v = known.get(st);
  if (!v) {
    const th = parts.theme || {};
    v = Object.freeze({ kind: st.venue, bowl: st.bowl || null, home: String(th.homeKey || (th.home && th.home.abbr) || ""), banks: st.banks || null });
    known.set(st, v);
  }
  return v;
}
