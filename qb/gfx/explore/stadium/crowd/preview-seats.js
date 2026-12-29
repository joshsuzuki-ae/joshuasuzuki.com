// Preview only: gives the prototype's seats the flags the new stadium will
// supply, and lets the address pick variants for comparison.
//   ?o={...} options for createCrowd   ?pack=name another atlas in alt/
//   ?strips the row-strip alternative   ?baked sun and ambient on each seat
//   ?home=rrggbb,rrggbb other team colours
import { createCrowd, loadCrowd } from "./index.js";
import { loadFrom } from "./load.js";
import { loadStrips, createStrips } from "./compare/strips.js";

export function load(q) {
  const alt = q.get("pack"), at = (f) => new URL(`./alt/${alt}/${f}`, import.meta.url);
  if (q.has("old")) return null;
  if (q.has("strips")) return loadStrips();
  return alt ? loadFrom({ meta: at("crowd.json"), bin: at("crowd.bin"), color: at("color.webp"), shade: at("shade.webp"), mask: at("mask.webp") }) : loadCrowd();
}

export function make({ light, assets, seats, theme, density, loaded }, q) {
  seats = seats.map((s) => {
    const t = { ...s, away: !s.upper && s.section === 13, club: !s.upper && s.row >= 18 && Math.abs(s.x - 26.667) > 50 && s.y > 20 && s.y < 80, stand: s.section >= 90 };
    if (q.has("baked")) {
      const a = light.U.uSkyAvg.value;
      t.sun = Math.sin(s.x * 0.15) > 0 ? 1 : 0;
      t.amb = [a.x * s.sky, a.y * s.sky, a.z * s.sky];
    }
    return t;
  });
  const h = q.get("home");
  if (h) { const [p, s] = h.split(","); theme = { ...theme, home: { ...theme.home, primary: `#${p}`, secondary: `#${s}` } }; }
  if (q.has("strips")) return createStrips({ light, seats, theme, loaded });
  return createCrowd({ light, assets, seats, theme, density, loaded, options: q.get("o") ? JSON.parse(q.get("o")) : {} });
}
