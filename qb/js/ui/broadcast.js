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
