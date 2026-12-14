import { createRng } from "./rng.js";
import { clamp } from "./geom.js";
import { exp } from "./math.js";

// Real NFL score generation: every score is a sum of actual scoring plays
// (touchdowns with PAT/missed PAT/2-pt, field goals, and the rare safety),
// scaled to the elapsed game clock. Never produces impossible totals like 1
// or two-safety 4, and keeps early-quarter scores realistically low.

function parseQuarter(q) {
  if (typeof q === "number" && q >= 1 && q <= 4) return q;
  if (typeof q === "string") {
    const n = Number(q.replace(/^Q/i, ""));
    if (n >= 1 && n <= 4) return n;
  }
  return 3;
}

function parseClockMin(clock) {
  if (typeof clock === "number" && Number.isFinite(clock)) return clamp(clock / 60, 0, 15);
  if (typeof clock === "string") {
    const parts = clock.split(":").map(Number);
    if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      return clamp(parts[0] + parts[1] / 60, 0, 15);
    }
  }
  return 7.5;
}

// Elapsed regulation minutes (0..60) from quarter ("Q1".."Q4" or 1..4) and
// clock ("M:SS" or seconds remaining in the quarter).
export function elapsedMinutes(quarter, clock) {
  const q = parseQuarter(quarter);
  const left = parseClockMin(clock);
  return clamp((q - 1) * 15 + (15 - left), 0, 60);
}

// Whether a single team's point total can be formed by standard NFL scoring
// plays (touchdowns + tries and field goals, with optional single safety).
// Excludes impossible 1 and two-safety-only 4.
export function isValidNflScore(n, allowSafety = true) {
  if (!Number.isInteger(n) || n < 0) return false;
  if (n === 1 || n === 4) return false;
  if (!allowSafety && (n === 2 || n === 5)) return false;
  return true;
}

// How naturally a single team's score arises from ordinary NFL scoring plays
// (sums of 7s and 3s rank highest; missed-PAT 6s next; 2-pt 8s lower).
function scoreWeight(n) {
  if (!isValidNflScore(n, false)) return 0;
  let best = 0;
  for (let td7 = 0; td7 * 7 <= n; td7++) {
    for (let fg = 0; td7 * 7 + fg * 3 <= n; fg++) {
      const rem = n - td7 * 7 - fg * 3;
      if (rem === 0) {
        // Prefer fewer field goals over 4+ FGs when both sum to n.
        const w = fg <= 3 ? 12 : fg <= 4 ? 6 : 2.5;
        if (w > best) best = w;
      } else if (rem === 6) {
        if (3.5 > best) best = 3.5;
      } else if (rem === 8) {
        if (2.2 > best) best = 2.2;
      } else if (rem === 12 || rem === 14 || rem === 16) {
        if (1.2 > best) best = 1.2;
      }
    }
  }
  return best || 0.8;
}

function poisson(rng, lambda, cap) {
  if (lambda <= 0 || cap <= 0) return 0;
  const limit = exp(-lambda);
  let k = 0;
  let p = 1;
  while (k < cap) {
    p *= rng.next();
    if (p <= limit) break;
    k += 1;
  }
  return k;
}

function rollTeamScore(rng, elapsed, maxDrives) {
  const lambda = (elapsed / 60) * 4.3;
  const drives = poisson(rng, lambda, maxDrives);
  let pts = 0;
  let hadSafety = false;
  for (let i = 0; i < drives; i++) {
    const w = elapsed < 15
      ? [[7, 54], [3, 42.5], [6, 3.5]]
      : elapsed < 25
        ? [[7, 53], [3, 42], [6, 4.6], ...(hadSafety ? [] : [[2, 0.4]])]
        : [[7, 52], [3, 41], [6, 4.0], [8, 2.6], ...(hadSafety ? [] : [[2, 0.4]])];
    const p = rng.weighted(w);
    if (p === 2) hadSafety = true;
    pts += p;
  }
  return pts;
}

// Draw a plausible pair of real NFL scores `{ us, them, margin }` for a given
// quarter and clock. Optionally constrains `margin = us - them` via `maxMargin`
// or `marginRange: [lo, hi]`.
export function nflScores(rng, { quarter = "Q3", clock = "7:30", maxMargin = 10, marginRange = null } = {}) {
  const elapsed = elapsedMinutes(quarter, clock);
  const maxPerTeam = elapsed < 1.5 ? 0 : elapsed <= 15 ? Math.min(3, Math.max(1, Math.floor((elapsed + 1) / 3.5))) : Math.min(6, Math.max(2, Math.floor(elapsed / 2.4)));
  const maxCombined = elapsed < 1.5 ? 0 : Math.min(11, Math.max(1, Math.floor(elapsed / 1.5)));
  let best = null;
  let bestErr = Infinity;
  for (let attempt = 0; attempt < 32; attempt++) {
    let us = rollTeamScore(rng, elapsed, maxPerTeam);
    let them = rollTeamScore(rng, elapsed, maxPerTeam);
    if (maxCombined === 1 && us > 0 && them > 0) {
      if (rng.chance(0.5)) us = 0;
      else them = 0;
    }
    const m = us - them;
    if (marginRange) {
      const [lo, hi] = marginRange;
      if (m >= lo && m <= hi) return { us, them, margin: m };
      const err = m < lo ? lo - m : m - hi;
      if (err < bestErr) {
        bestErr = err;
        best = { us, them, margin: m };
      }
    } else if (maxMargin === null || Math.abs(m) <= maxMargin) {
      return { us, them, margin: m };
    } else {
      const err = Math.abs(m) - maxMargin;
      if (err < bestErr) {
        bestErr = err;
        best = { us, them, margin: m };
      }
    }
  }
  if (marginRange) {
    const [lo, hi] = marginRange;
    const target = clamp(best ? best.margin : Math.round((lo + hi) / 2), lo, hi);
    return nflScoresForMargin(String(rng.int(0, 1e9)), target, quarter, clock);
  }
  return best || { us: 0, them: 0, margin: 0 };
}

// Deterministic real NFL score pair `{ us, them, margin }` matching an exact
// score margin `margin = us - them` for a given quarter and clock. Used when a
// caller has a margin without explicit team totals.
export function nflScoresForMargin(seedKey, margin, quarter = "Q3", clock = null) {
  const m = Math.round(Number(margin) || 0);
  const abs = Math.abs(m);
  const elapsed = elapsedMinutes(quarter, clock ?? "7:30");
  const q = parseQuarter(quarter);
  // Target lower team score by quarter/clock; keep Q1 compact.
  const targetLo = q === 1 ? clamp(elapsed * 0.28, 0, 4) : clamp((elapsed / 60) * 21 - abs * 0.5, 0, 27);
  const hiCap = q === 1 ? Math.max(8, abs + 7) : q === 2 ? Math.max(20, abs + 14) : q === 3 ? Math.max(28, abs + 17) : Math.max(38, abs + 24);
  const minLo = q === 1 ? 0 : q === 2 ? 0 : q === 3 ? 3 : 6;
  const candidates = [];
  for (let lo = minLo; lo + abs <= hiCap; lo++) {
    const hi = lo + abs;
    if (!isValidNflScore(lo, false) || !isValidNflScore(hi, false)) continue;
    // In Q1, disallow 2-pt-only totals (8, 11) unless no simpler option fits.
    const wLo = scoreWeight(lo);
    const wHi = scoreWeight(hi);
    const dist = Math.abs(lo - targetLo);
    const spread = q === 1 ? 2.5 : 5.5;
    const w = wLo * wHi * exp(-(dist * dist) / (2 * spread * spread));
    if (w > 0) candidates.push([[lo, hi], w]);
  }
  if (!candidates.length) {
    // Fallback: smallest valid non-safety NFL pair with exact difference abs.
    for (let lo = 0; lo <= 40; lo++) {
      const hi = lo + abs;
      if (isValidNflScore(lo, false) && isValidNflScore(hi, false)) {
        candidates.push([[lo, hi], 1]);
        break;
      }
    }
  }
  const rng = createRng(`nfl-margin:${seedKey}:${q}:${clock ?? ""}:${m}`);
  const [lo, hi] = rng.weighted(candidates);
  const us = m >= 0 ? hi : lo;
  const them = m >= 0 ? lo : hi;
  return { us, them, margin: us - them };
}
