// The venues. Each home team plays in one of six kinds of stadium,
// dressed in its own colors and set against its own scenery.
import { createSite } from "./parts.js";
import { openDyes, closeDyes, useDyes } from "./dye.js";
import { palette } from "./common.js";
import * as mast from "./venue-mast.js";
import * as halo from "./venue-halo.js";
import * as span from "./venue-span.js";
import * as open from "./venue-open.js";
import * as heritage from "./venue-heritage.js";
import * as cauldron from "./venue-cauldron.js";

export const VENUES = { mast, halo, span, open, heritage, cauldron };
// Where a kind's teams play while its own venue is still a stand-in.
const STAND_IN = { halo: "mast", span: "cauldron", open: "mast", heritage: "cauldron" };
const built = (kind) => (STAND_IN[kind] && VENUES[kind].build === mast.build ? STAND_IN[kind] : kind);

const HOMES = {
  mast: ["SF", "MIA", "JAX", "TB", "SD", "CAR"],
  halo: ["LAR", "LAC", "ATL", "LV", "DET"],
  span: ["SEA", "DAL", "HOU", "MIN", "ARI", "IND"],
  open: ["PIT", "CLE", "CIN", "TEN", "DEN"],
  heritage: ["CHI", "GB", "BAL", "NE", "PHI", "WAS"],
  cauldron: ["KC", "BUF", "NYG", "NYJ", "NO", "OAK", "STL"],
};
const NAMES = {
  mast: ["BAYCREST PARK", "SAILPOINT FIELD", "WESTGATE STADIUM", "TIDEWATER PARK"],
  halo: ["MERIDIAN DOME", "AURORA PARK", "SOLSTICE ARENA", "HALCYON FIELD"],
  span: ["IRONSPAN FIELD", "HARBORLINE PARK", "TWIN ARCH STADIUM", "LONGREACH FIELD"],
  open: ["RIVERBEND FIELD", "FOUNDRY PARK", "CONFLUENCE STADIUM", "HIGHPLAINS FIELD"],
  heritage: ["OLD COMMONS", "GRANITE PARK", "FOUNDERS FIELD", "UNION GROUNDS"],
  cauldron: ["THUNDER RIDGE", "CROSSWIND FIELD", "PRAIRIE BOWL", "IRONWORKS STADIUM"],
};
const SCENERY = {
  SF: "hills", MIA: "palms", JAX: "palms", TB: "palms", SD: "palms", CAR: "city",
  PIT: "city", CLE: "city", CIN: "city", TEN: "city", DEN: "peaks",
  CHI: "city", GB: "trees", BAL: "city", NE: "trees", PHI: "city", WAS: "trees",
  KC: "hills", BUF: "trees", NYG: "city", NYJ: "city", NO: "city", OAK: "hills", STL: "city",
  SEA: "city", MIN: "city", ARI: "peaks", DAL: "trees", HOU: "city", IND: "city",
};
const WATER = new Set(["PIT", "CLE", "CIN", "TEN", "CHI", "BAL", "MIA", "TB", "JAX", "SEA"]);

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }

export function venueOf(theme) {
  const key = String(theme.homeKey || (theme.home && theme.home.abbr) || "SF");
  const h = hash(key), kinds = Object.keys(HOMES);
  const own = theme.venue && HOMES[theme.venue] ? theme.venue : kinds.find((k) => HOMES[k].includes(key)) || kinds[h % kinds.length];
  const kind = built(own), i = Math.max(0, HOMES[own].indexOf(key));
  const scenery = SCENERY[key] || VENUES[kind].sceneryKind || "city", water = WATER.has(key);
  // Everything the geometry depends on.
  const look = VENUES[kind].vary ? i % VENUES[kind].vary : 0;
  return { kind, key, seed: 1 + (h % 997), style: h % 4, name: NAMES[own][i % 4], scenery, water, variant: look, shape: `${kind}|${scenery}|${water ? 1 : 0}|${look}` };
}

// A venue's `build` may be a generator that yields between its parts.
export function* venueSteps(v) {
  const V = VENUES[v.kind], dyes = openDyes();
  try {
    const S = createSite(palette(V.palette ? V.palette(v) : {}), 17 + Object.keys(VENUES).indexOf(v.kind) * 31 + v.variant);
    let ext = V.build(S, v);
    if (ext && ext.next) {
      const it = ext;
      for (let r = it.next(); ; r = it.next()) {
        if (r.done) { ext = r.value; break; }
        closeDyes();
        yield;
        useDyes(dyes);
      }
    }
    return { S, ext: ext || {}, dyes };
  } finally { closeDyes(); }
}

export function buildVenue(v) {
  const it = venueSteps(v);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}
