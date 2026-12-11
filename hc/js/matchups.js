import { COVERAGES, FAMILY_NAMES } from "../../qb/js/sim/defense.js";
import { CONCEPTS } from "../../qb/js/sim/offense.js";

const ZONE = new Set(["C2", "C3", "C4", "C6", "FZ"]);

export function isMan(coverageKey) {
  const cov = COVERAGES[coverageKey];
  return cov.family === "C0" || cov.family === "C1" || coverageKey === "twoMan";
}

// Does the concept's "beats" line name the coverage they are in?
export function conceptFits(concept, coverageKey) {
  const cov = COVERAGES[coverageKey];
  const beats = (CONCEPTS[concept].beats || "").toLowerCase();
  const man = isMan(coverageKey);
  if (beats.includes(FAMILY_NAMES[cov.family].toLowerCase()) && coverageKey !== "twoMan") return true;
  if (man && /\bman\b/.test(beats)) return true;
  if (!man && ZONE.has(cov.family) && /\bzone\b/.test(beats)) return true;
  if (cov.pressure && /blitz|pressure|upfield|aggressive/.test(beats)) return true;
  if (cov.shell === "1" && /single-high/.test(beats)) return true;
  return false;
}

export function beatsText(concept) {
  const beats = CONCEPTS[concept].beats;
  return /^Cover /.test(beats) ? beats : beats[0].toLowerCase() + beats.slice(1);
}
