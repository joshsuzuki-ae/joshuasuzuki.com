// What each stadium asks of the daylight. Everything here is a scale or
// an offset on the look's own values, so a retuned look carries through.
import { CENTER_X, MID_Y } from "./shared.js";

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ramp = (a, b, v) => clamp((v - a) / (b - a), 0, 1);

// The kinds of stadium and who plays in them, as ../stadium/venues.js has
// them. Kept here so that lighting loads none of the stadium's builders;
// the kind the built stadium reports has the last word.
const HOMES = {
  mast: "SF MIA JAX TB SD CAR", halo: "LAR LAC ATL LV DET", span: "SEA DAL HOU MIN ARI IND",
  open: "PIT CLE CIN TEN DEN", heritage: "CHI GB BAL NE PHI WAS", cauldron: "KC BUF NYG NYJ NO OAK STL",
};
const KIND = new Map(Object.entries(HOMES).flatMap(([k, list]) => list.split(" ").map((t) => [t, k])));

export function venueFor(theme) {
  if (!theme || typeof theme !== "object") return null;
  const home = String(theme.homeKey || (theme.home && theme.home.abbr) || "");
  if (!home && !theme.venue) return null;
  const kind = Object.hasOwn(HOMES, String(theme.venue)) ? theme.venue : KIND.get(home) || null;
  return { kind, home, kit: kitOf(theme.home && theme.home.primary) };
}

// How bright the home crowd's shirts are, 0..1, from the team's color.
function kitOf(hex) {
  if (typeof hex !== "string" || !/^#[0-9a-f]{6}$/i.test(hex)) return 0.08;
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Reads how open and how pale a built stadium is.
export function measure(stadium) {
  const out = { sky: 0.85, cover: 0.1, pale: 0.25, alb: 0.28 };
  const seats = stadium && Array.isArray(stadium.seats) ? stadium.seats : [];
  let n = 0, sky = 0, cover = 0;
  for (let i = 0; i < seats.length; i += 7) {
    const s = seats[i] && seats[i].sky;
    if (!Number.isFinite(s)) continue;
    n++; sky += s; cover += ramp(0.85, 0.5, s);
  }
  if (n) { out.sky = sky / n; out.cover = cover / n; }

  const kids = (stadium && stadium.group && stadium.group.children) || [];
  const shell = kids.find((o) => o.name === "shell");
  const g = shell && shell.geometry, A = g && g.attributes;
  const P = A && A.position && A.position.array, C = A && A.aCol && A.aCol.array, N = A && A.aNrm && A.aNrm.array, I = g && g.index && g.index.array;
  if (!P || !C || !N || !I || !(C instanceof Uint8Array) || A.aCol.itemSize !== 4 || A.aNrm.itemSize !== 4 || P.length < A.position.count * 3) return out;
  // Faces seen from the field: turned inward or up, sampled.
  let area = 0, lum = 0, pale = 0;
  const tris = Math.floor(I.length / 3), step = Math.max(1, Math.floor(tris / 12000));
  for (let t = 0; t < tris; t += step) {
    const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2];
    // Faces in team colors keep no color of their own here.
    if (N[a * 4 + 3] > 0) continue;
    const x = P[a * 3], y = P[a * 3 + 1], z = P[a * 3 + 2];
    const nx = N[a * 4] / 127, ny = N[a * 4 + 1] / 127, nz = N[a * 4 + 2] / 127;
    const dx = CENTER_X - x, dy = MID_Y - y, d = Math.hypot(dx, dy) || 1;
    if (nz < -0.3 || (nx * dx + ny * dy) / d < -0.2) continue;
    const ux = P[b * 3] - x, uy = P[b * 3 + 1] - y, uz = P[b * 3 + 2] - z, vx = P[c * 3] - x, vy = P[c * 3 + 1] - y, vz = P[c * 3 + 2] - z;
    const w = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (!(w > 0)) continue;
    const l = (0.2126 * C[a * 4] ** 2 + 0.7152 * C[a * 4 + 1] ** 2 + 0.0722 * C[a * 4 + 2] ** 2) / 65025;
    area += w; lum += w * l; pale += w * ramp(0.25, 0.5, l);
  }
  if (area > 0) { out.alb = lum / area; out.pale = pale / area; }
  return out;
}

// The fit for one stadium under one look. All of it follows from what was
// built and what the home crowd wears, so a rebuilt stadium refits itself.
//   tune     scales on the look's tune
//   venue, venue2   uGxVenue and uGxVenue2 (lighting-stands.js)
//   exposure scale on the look's exposure
export function fitFor(M, look = {}) {
  const cover = ramp(0.08, 0.32, M.cover), pale = ramp(0.2, 0.55, M.pale);
  const kit = look.venue && Number.isFinite(look.venue.kit) ? look.venue.kit : 0.08;
  const dark = ramp(0.1, 0.01, kit);
  // 1 under a low sun, 0 under a high one.
  const low = ramp(0.96, 0.75, Number.isFinite(look.elev) ? look.elev : 0.8);
  return {
    tune: {
      stands: 1.05 + 0.12 * cover,
      crowd: 1.05 + 0.2 * cover + 0.25 * dark,
      // Roofs shade the side stands, which then need more of the lift.
      ends: 0.9 - 0.3 * cover,
      lean: 0.75 - 0.15 * cover,
    },
    venue: [0.5 + 0.4 * cover, 0.35 + 0.4 * cover, 0.8 + 1.0 * pale + 0.3 * (1 - low), 1],
    venue2: [0.4 + 0.5 * cover, 0, 0, 0.5],
    exposure: 1 + 0.03 * cover - 0.015 * pale,
  };
}
