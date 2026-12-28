// What the menu says about a situation, in words a fan would use. The facts
// come from ../../js/sim/situations.js; only the short names are written here.
import { SITUATIONS } from "../../js/sim/situations.js";
import { clockText } from "../../js/sim/series.js";
import { teamByCode } from "../../js/render/teams.js";

export const GROUPS = [
  { id: "two-minute", name: "Two-minute" },
  { id: "run-out", name: "Hold the lead" },
  { id: "comeback", name: "Comebacks" },
];

const LEVELS = ["", "Easy", "Fairly easy", "Medium", "Hard", "Very hard"];

export const SHORT_NAMES = {
  "sb34-titans-one-yard-short": "One yard short",
  "sb36-patriots-no-timeouts-fg": "Walk-off field goal",
  "sb38-patriots-kasay-kickoff-fg": "Short field to win it",
  "2012-div-ravens-mile-high-miracle": "Mile High Miracle",
  "2016-wc-packers-q2-halftime-td": "Hail Mary before the half",
  "2018-wk2-vikings-td-plus-two": "Touchdown and two",
  "2021-div-chiefs-13-seconds-fg": "13 seconds",
  "sb57-eagles-q2-halftime-fg": "Points before the half",
  "sb58-chiefs-regulation-tying-fg": "Kick to force overtime",
  "2025-div-bears-tying-td": "Tie it from midfield",
  "2003-div-patriots-138-edge": "Too early to kneel",
  "2008-wc-cardinals-410-3to": "Kill four minutes",
  "2010-afccg-steelers-256-3to": "Throw to ice it",
  "2014-div-packers-406-2to": "Four-minute drive",
  "2016-div-steelers-own-5-1to": "Backed up at the 5",
  "2022-wc-bills-zero-def-to": "One first down ends it",
  "2023-wc-lions-407-1to": "Protect a one-point lead",
  "2024-afccg-chiefs-post-2mw-3to": "Outlast three timeouts",
  "2025-afccg-patriots-211-1to": "Third-down seal",
  "2026-wk13-patriots-own-1-2to": "Backed up at the 1",
  "2003-mnf-colts-down-21-bucs": "Down 21, under five minutes",
  "2010-wk15-eagles-down-21-giants": "Miracle at the New Meadowlands",
  "2014-nfccg-seahawks-down-12-packers": "Down 12, one timeout",
  "sb51-patriots-down-19-falcons": "Down 19 in the fourth",
  "2022-wk2-jets-down-13-browns": "Down 13, no timeouts",
  "2022-wk2-dolphins-down-21-ravens": "Down 21, one quarter left",
  "2023-mnf-titans-down-14-dolphins": "Down 14 in Miami",
  "2024-snf-lions-down-10-texans": "Down 10, one quarter left",
  "2025-wc-bears-down-11-packers": "Down 11 with 6:30 left",
  "2026-wk14-buccaneers-down-9-ravens": "Down 9, ten minutes left",
};

function needOf({ need, start }) {
  const margin = start.us - start.them;
  if (need === "run-out") return "Run out the clock";
  if (start.quarter === 2) return need === "fg" ? "Field goal before the half" : "Touchdown before the half";
  // (A touchdown and two is 8, so 17 down takes a third score.)
  if (need === "two-scores") return margin < -16 ? "Three scores" : "Two scores";
  if (need === "td+2") return "Touchdown and two to tie";
  const kick = need === "fg";
  return `${kick ? "Field goal" : "Touchdown"} to ${margin + (kick ? 3 : 7) > 0 ? "win" : "tie"}`;
}

// How much two colors differ to the eye, from 1 to 21 (WCAG's contrast ratio).
function contrast(a, b) {
  const [x, y] = [a, b].map((hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  });
  return Math.max(x / y, y / x);
}

// The words on a team's color: white or dark, whichever reads better.
const inkOn = (hex) => ["#ffffff", "#0c1016"].reduce((a, b) => (contrast(b, hex) > contrast(a, hex) ? b : a));

// A team from teams.js as the graphics show it. (Two share Los Angeles and New
// York, but beside an opponent the city is enough.)
export const teamLook = (t) => ({ city: t.label.replace(/\s+(Powder|Royal|Blue|Green)$/i, ""), color: t.primary, ink: inkOn(t.primary), trim: t.secondary, trimInk: inkOn(t.secondary) });

function describe(sit) {
  const s = sit.start;
  const cut = sit.title.indexOf(" — ");
  const event = cut > 0 ? sit.title.slice(0, cut) : sit.title;
  const yard = Math.round(s.los);
  const side = (code, score) => ({ code, score, ...teamLook(teamByCode(code)) });
  return {
    id: sit.id,
    sit,
    group: sit.category,
    name: SHORT_NAMES[sit.id] || sit.title.slice(cut + 3),
    event: /^Super Bowl/.test(event) ? `${event}, ${sit.date.slice(0, 4)}` : event,
    us: side(sit.offense, s.us),
    them: side(sit.defense, s.them),
    quarter: s.quarter === 2 ? "2nd" : "4th",
    clock: clockText(s.clock),
    need: needOf(sit),
    timeouts: `You ${s.timeouts}, them ${s.oppTimeouts}`,
    spot: `${yard === 50 ? "Midfield" : yard < 50 ? `Own ${yard}` : `Their ${100 - yard}`}, ${100 - yard} yards to go`,
    level: LEVELS[sit.difficulty],
    brief: sit.brief,
  };
}

export const ALL = SITUATIONS.map(describe);
export const byId = (id) => ALL.find((s) => s.id === id);

// What is still needed from the score as it stands.
export function liveNeed(sit, us, them) {
  const margin = us - them;
  if (sit.need === "run-out") return margin > 0 ? "Run out the clock" : "Get the lead back";
  if (sit.start && sit.start.quarter === 2 && sit.goal && sit.goal.kind === "score_half") return needOf(sit);
  if (margin > 0) return `Up ${margin}`;
  if (margin === 0) return "Tied";
  const down = -margin;
  if (down <= 3) return `Down ${down}: a field goal ${down === 3 ? "ties" : "takes the lead"}`;
  if (down <= 8) return `Down ${down}: a touchdown ${down < 7 ? "takes the lead" : down === 7 ? "ties" : "and two ties"}`;
  return `Down ${down}: ${down > 16 ? "three" : "two"} scores needed`;
}

// The try after a touchdown: the score now and what each choice makes it.
export function tryLine(us, them) {
  const after = (n) => {
    const m = us + n - them;
    return m > 0 ? `up ${m}` : m === 0 ? "tied" : `down ${-m}`;
  };
  return `Kick to be ${after(1)}, or go for two to be ${after(2)}.`;
}
