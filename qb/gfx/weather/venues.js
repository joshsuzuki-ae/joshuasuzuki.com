// Which kind of venue a home team plays in, known before the stadium is
// built, so a look can be tuned to it. Mirrors stadium/venues.js.
const HOMES = {
  mast: ["SF", "MIA", "JAX", "TB", "SD", "CAR"],
  halo: ["LAR", "LAC", "ATL", "LV", "DET"],
  span: ["SEA", "DAL", "HOU", "MIN", "ARI", "IND"],
  open: ["PIT", "CLE", "CIN", "TEN", "DEN"],
  heritage: ["CHI", "GB", "BAL", "NE", "PHI", "WAS"],
  cauldron: ["KC", "BUF", "NYG", "NYJ", "NO", "OAK", "STL"],
};
export const VENUE_KINDS = Object.keys(HOMES);

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }

export function venueFor(theme) {
  if (!theme) return { venue: null, home: null };
  const home = String(theme.homeKey || (theme.home && theme.home.abbr) || "");
  if (!home && !theme.venue) return { venue: null, home: null };
  const venue = theme.venue && HOMES[theme.venue] ? theme.venue : VENUE_KINDS.find((k) => HOMES[k].includes(home)) || VENUE_KINDS[hash(home) % VENUE_KINDS.length];
  return { venue, home };
}

const plain = (v) => v && typeof v === "object" && !Array.isArray(v);
export function over(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) out[k] = plain(v) && plain(a[k]) ? over(a[k], v) : v;
  return out;
}

// The look as this venue has it. `tuned` names the overrides applied.
export function forVenue(L, theme) {
  const at = venueFor(theme);
  const V = L.venues || {}, keys = [at.venue, at.home].filter((k) => k && V[k]);
  let out = { ...L, ...at, tuned: keys.join("+") };
  for (const k of keys) out = over(out, V[k]);
  return out;
}
