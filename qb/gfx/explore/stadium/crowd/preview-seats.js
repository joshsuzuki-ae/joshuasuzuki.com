// Preview only: gives the prototype's seats the flags the new stadium will
// supply, and lets the address pick variants for comparison.
//   ?old the prototype's crowd   ?o={...} options for createCrowd
//   ?pack=name another atlas in alt/   ?strips the row-strip alternative
//   ?baked test sun and ambient on each seat   ?home=rrggbb,rrggbb other colours
import { createCrowd, loadCrowd } from "./index.js";
import { loadFrom } from "./load.js";
import { loadStrips, createStrips } from "./compare/strips.js";
import { createCrowd as oldCrowd, loadCrowdAssets } from "../../../render/crowd.js";

const q = new URLSearchParams(location.search);

export function load() {
  const alt = q.get("pack"), at = (f) => new URL(`./alt/${alt}/${f}`, import.meta.url);
  if (q.has("old")) return loadCrowdAssets();
  if (q.has("strips")) return loadStrips();
  return alt ? loadFrom({ meta: at("crowd.json"), bin: at("crowd.bin"), color: at("color.webp"), shade: at("shade.webp"), mask: at("mask.webp"), body: at("body.webp"), bodymask: at("bodymask.webp") }) : loadCrowd();
}

export function make({ light, assets, seats, theme, density, data }) {
  if (q.has("old")) return oldCrowd({ light, assets, seats, theme, density, data });
  // Same visiting section as the prototype picks, for a fair comparison.
  let visit = null, best = Infinity;
  for (const s of seats) {
    if (s.upper || s.section >= 90) continue;
    const d = (s.x - 71.667) ** 2 + (s.y - 112) ** 2 + s.z * s.z * 0.5;
    if (d < best) { best = d; visit = s.section; }
  }
  seats = seats.map((s) => {
    const stand = s.section >= 90;
    const t = { ...s, away: !stand && !s.upper && s.section === visit, club: !s.upper && s.row >= 18 && Math.abs(s.x - 26.667) > 50 && s.y > 20 && s.y < 80, stand };
    if (q.has("baked")) {
      // Dim, physically scaled bounce light, darker toward the back rows.
      const a = light.U.uSkyAvg.value, k = 0.45 - 0.3 * Math.min(1, s.row / 30);
      t.amb = [a.x * k, a.y * k, a.z * k];
    }
    return t;
  });
  const h = q.get("home");
  if (h) { const [p, s] = h.split(","); theme = { ...theme, home: { ...theme.home, primary: `#${p}`, secondary: `#${s}` } }; }
  if (q.has("strips")) return createStrips({ light, seats, theme, loaded: data });
  return createCrowd({ light, assets, seats, theme, density, loaded: data, options: q.get("o") ? JSON.parse(q.get("o")) : {} });
}
