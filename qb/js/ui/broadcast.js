import { h } from "./dom.js";
import { nflScoresForMargin } from "../sim/scores.js";

// The game margin behind the score bug: the Daily's situation.
function margin(scenario) {
  return scenario.score !== undefined ? scenario.score : null;
}

export function scoreBugScores(theme, scenario, game) {
  if (scenario && Number.isFinite(scenario.us) && Number.isFinite(scenario.them)) {
    return { home: theme.road ? scenario.them : scenario.us, away: theme.road ? scenario.us : scenario.them };
  }
  const m = scenario ? margin(scenario) : null;
  if (m === null) return { home: null, away: null };
  const { us, them } = nflScoresForMargin((game && game.seedKey) || "", m, scenario.quarter, scenario.clock);
  return { home: theme.road ? them : us, away: theme.road ? us : them };
}

// TV score bug: visitor and home in team colors, with scores when the
// situation has one. The margin is the player's team's.
export function scoreBugTeams(theme, scenario, game) {
  const { home, away } = scoreBugScores(theme, scenario, game);
  const chip = (team, score, cls) => h("span", { class: `team ${cls}`, vars: { "--tc": team.primary, "--ts": team.secondary } }, h("b", { text: team.abbr }), score !== null ? h("i", { text: String(score) }) : null);
  return [chip(theme.away, away, "away"), chip(theme.home, home, "home")];
}

// "Q4 2:31" for the Daily's situations.
export function quarterText(scenario, game) {
  if (game.mode !== "daily" || !scenario.quarter) return null;
  return `${scenario.quarter} ${scenario.clock}`;
}

// The yards on the lower third: whole yards, but a gain or loss under half
// a yard keeps a decimal so it never reads as no gain.
export function yardsText(y) {
  if (!Number.isFinite(y) || Math.abs(y) < 0.05) return "0";
  const r = Math.round(y);
  if (r === 0) return `${y < 0 ? "−" : "+"}${Math.abs(y).toFixed(1)}`;
  return `${r > 0 ? "+" : "−"}${Math.abs(r)}`;
}

// How loud the crowd still is after `dt` seconds: 0.995 of it every 60th of a second.
export const cheerAfter = (level, dt) => level * Math.pow(0.995, Math.max(0, dt) * 60);

// Where the big result lettering goes ("First down", "Touchdown", "Sack").
// The game sets it in the middle of the stage. At the whistle the broadcast
// camera has just swung to the tackle, so the middle of the stage is the
// ball carrier, and the lettering landed on him. Plain logic, no DOM, so it
// can be tested on its own.

// The broadcast camera leaves the top of the picture to the stadium (rigs.js
// keeps the play under 0.27 to 0.3 of the way down). The lettering sits in
// that band, its middle this far down the stage.
export const BAND = 0.17;

// h: the stage's height. top, bottom: how far the game's graphics come in
// from those edges. size: the lettering's height. keep: the spans of the
// stage, top to bottom, of the men it must not cover (the ball carrier and
// the man who got him, where they are under the lettering's width). gap:
// clear space to leave. All in CSS pixels. Returns where the middle of the
// lettering goes, down from the top of the stage.
export function bannerY({ h, top = 0, bottom = 0, size, keep = [], gap = 14 }) {
  const half = size / 2;
  const lo = top + gap + half;
  const hi = Math.max(lo, h - bottom - gap - half);
  const clear = (y) => keep.every((k) => y + half + gap <= k.top || y - half - gap >= k.bottom);
  const band = Math.max(lo, Math.min(hi, h * BAND));
  if (clear(band)) return band;
  // A man is up there (a deep ball caught far off, the film camera): over
  // the highest of them if there is room, or else under the lowest.
  const over = Math.min(...keep.map((k) => k.top)) - gap - half;
  if (over >= lo) return over;
  const under = Math.max(...keep.map((k) => k.bottom)) + gap + half;
  if (under <= hi) return under;
  // No room clear of them at all: the end of the stage farther from them.
  const mid = (Math.min(...keep.map((k) => k.top)) + Math.max(...keep.map((k) => k.bottom))) / 2;
  return mid > (lo + hi) / 2 ? lo : hi;
}
