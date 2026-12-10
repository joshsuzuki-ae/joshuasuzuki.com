import { h } from "./dom.js";

function hash(str) {
  let n = 7;
  for (let i = 0; i < str.length; i++) n = (n * 31 + str.charCodeAt(i)) >>> 0;
  return n;
}

// The game margin behind the score bug: the Daily's situation.
function margin(scenario) {
  return scenario.score !== undefined ? scenario.score : null;
}

// TV score bug: visitor and home in team colors, with scores when the
// situation has one. The margin is the player's team's.
export function scoreBugTeams(theme, scenario, game) {
  const m = margin(scenario);
  let home = null;
  let away = null;
  if (m !== null) {
    const base = 10 + (hash(game.seedKey || "") % 15);
    const ours = base + Math.max(0, m);
    const theirs = base + Math.max(0, -m);
    home = theme.road ? theirs : ours;
    away = theme.road ? ours : theirs;
  }
  const chip = (team, score, cls) => h("span", { class: `team ${cls}`, vars: { "--tc": team.primary, "--ts": team.secondary } }, h("b", { text: team.abbr }), score !== null ? h("i", { text: String(score) }) : null);
  return [chip(theme.away, away, "away"), chip(theme.home, home, "home")];
}

// "Q4 2:31" for the Daily's situations.
export function quarterText(scenario, game) {
  if (game.mode !== "daily" || !scenario.quarter) return null;
  return `${scenario.quarter} ${scenario.clock}`;
}
