import { h } from "./dom.js";

function hash(str) {
  let n = 7;
  for (let i = 0; i < str.length; i++) n = (n * 31 + str.charCodeAt(i)) >>> 0;
  return n;
}

// The game margin behind the score bug: the Daily's situation, or the drive
// modes' fixed deficit and lead. Null when the mode has no score.
function margin(scenario, game) {
  if (game.mode === "daily" && scenario.score !== undefined) return scenario.score;
  if (game.mode === "twoMinute") return -4;
  if (game.mode === "fourMinute") return 4;
  return null;
}

// TV score bug: visitor and home in team colors, with scores when the
// situation has one. The player's team is home.
export function scoreBugTeams(theme, scenario, game) {
  const m = margin(scenario, game);
  let home = null;
  let away = null;
  if (m !== null) {
    const base = 10 + (hash(game.seedKey || "") % 15);
    home = base + Math.max(0, m);
    away = base + Math.max(0, -m);
  }
  const chip = (team, score, cls) => h("span", { class: `team ${cls}`, vars: { "--tc": team.primary, "--ts": team.secondary } }, h("b", { text: team.abbr }), score !== null ? h("i", { text: String(score) }) : null);
  return [chip(theme.away, away, "away"), chip(theme.home, home, "home")];
}

// "Q4 2:31" for the Daily's situations.
export function quarterText(scenario, game) {
  if (game.mode !== "daily" || !scenario.quarter) return null;
  return `${scenario.quarter} ${scenario.clock}`;
}
