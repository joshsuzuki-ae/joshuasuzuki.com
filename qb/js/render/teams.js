// Team palettes for the broadcast look: colors only, no logos, marks or
// nicknames. Tan-gold helmets lean metallic so they don't read as heads. Labels are cities, or a descriptive color where two teams share
// a city. Each team has a home (dark) and an away (white) uniform.
//
// Fields: label, abbr, primary, secondary, accent, helmet, stripe, mask,
// homeJersey, homeNumber, homeOutline, homePants, awayNumber, awayOutline,
// awayPants, socks.
const T = (abbr, label, c) => ({ abbr, label, ...c });

export const TEAMS = {
  ARI: T("ARI", "Arizona", { primary: "#97233F", secondary: "#FFB612", accent: "#000000", helmet: "#F4F4F2", stripe: "#97233F", mask: "#1a1a1a", homeJersey: "#97233F", homeNumber: "#FFFFFF", homeOutline: "#000000", homePants: "#F4F4F2", awayNumber: "#97233F", awayOutline: "#000000", awayPants: "#F4F4F2", socks: "#97233F" }),
  ATL: T("ATL", "Atlanta", { primary: "#A71930", secondary: "#000000", accent: "#A5ACAF", helmet: "#111111", stripe: "#A71930", mask: "#111111", homeJersey: "#111111", homeNumber: "#FFFFFF", homeOutline: "#A71930", homePants: "#F4F4F2", awayNumber: "#111111", awayOutline: "#A71930", awayPants: "#111111", socks: "#111111" }),
  BAL: T("BAL", "Baltimore", { primary: "#241773", secondary: "#9E7C0C", accent: "#000000", helmet: "#111111", stripe: "#241773", mask: "#111111", homeJersey: "#241773", homeNumber: "#FFFFFF", homeOutline: "#9E7C0C", homePants: "#F4F4F2", awayNumber: "#241773", awayOutline: "#9E7C0C", awayPants: "#F4F4F2", socks: "#241773" }),
  BUF: T("BUF", "Buffalo", { primary: "#00338D", secondary: "#C60C30", accent: "#FFFFFF", helmet: "#F4F4F2", stripe: "#C60C30", mask: "#00338D", homeJersey: "#00338D", homeNumber: "#FFFFFF", homeOutline: "#C60C30", homePants: "#F4F4F2", awayNumber: "#00338D", awayOutline: "#C60C30", awayPants: "#00338D", socks: "#00338D" }),
  CAR: T("CAR", "Carolina", { primary: "#0085CA", secondary: "#101820", accent: "#BFC0BF", helmet: "#BFC0BF", stripe: "#0085CA", mask: "#101820", homeJersey: "#101820", homeNumber: "#0085CA", homeOutline: "#FFFFFF", homePants: "#BFC0BF", awayNumber: "#0085CA", awayOutline: "#101820", awayPants: "#BFC0BF", socks: "#0085CA" }),
  CHI: T("CHI", "Chicago", { primary: "#0B162A", secondary: "#C83803", accent: "#FFFFFF", helmet: "#0B162A", stripe: "#C83803", mask: "#8a8f99", homeJersey: "#0B162A", homeNumber: "#FFFFFF", homeOutline: "#C83803", homePants: "#F4F4F2", awayNumber: "#0B162A", awayOutline: "#C83803", awayPants: "#F4F4F2", socks: "#0B162A" }),
  CIN: T("CIN", "Cincinnati", { primary: "#FB4F14", secondary: "#000000", accent: "#FFFFFF", helmet: "#FB4F14", stripe: "#111111", mask: "#111111", homeJersey: "#111111", homeNumber: "#FB4F14", homeOutline: "#FFFFFF", homePants: "#F4F4F2", awayNumber: "#111111", awayOutline: "#FB4F14", awayPants: "#F4F4F2", socks: "#111111" }),
  CLE: T("CLE", "Cleveland", { primary: "#311D00", secondary: "#FF3C00", accent: "#FFFFFF", helmet: "#FF3C00", stripe: "#311D00", mask: "#F4F4F2", homeJersey: "#311D00", homeNumber: "#FF3C00", homeOutline: "#FFFFFF", homePants: "#F4F4F2", awayNumber: "#FF3C00", awayOutline: "#311D00", awayPants: "#311D00", socks: "#311D00" }),
  DAL: T("DAL", "Dallas", { primary: "#041E42", secondary: "#869397", accent: "#FFFFFF", helmet: "#B0B7BC", stripe: "#041E42", mask: "#041E42", homeJersey: "#041E42", homeNumber: "#FFFFFF", homeOutline: "#869397", homePants: "#9DA5A9", awayNumber: "#041E42", awayOutline: "#869397", awayPants: "#9DA5A9", socks: "#041E42" }),
  DEN: T("DEN", "Denver", { primary: "#FB4F14", secondary: "#002244", accent: "#FFFFFF", helmet: "#002244", stripe: "#FB4F14", mask: "#002244", homeJersey: "#FB4F14", homeNumber: "#002244", homeOutline: "#FFFFFF", homePants: "#F4F4F2", awayNumber: "#002244", awayOutline: "#FB4F14", awayPants: "#F4F4F2", socks: "#002244" }),
  DET: T("DET", "Detroit", { primary: "#0076B6", secondary: "#B0B7BC", accent: "#000000", helmet: "#B0B7BC", stripe: "#0076B6", mask: "#0076B6", homeJersey: "#0076B6", homeNumber: "#FFFFFF", homeOutline: "#B0B7BC", homePants: "#B0B7BC", awayNumber: "#0076B6", awayOutline: "#B0B7BC", awayPants: "#B0B7BC", socks: "#0076B6" }),
  GB: T("GB", "Green Bay", { primary: "#203731", secondary: "#FFB612", accent: "#FFFFFF", helmet: "#FFB612", stripe: "#203731", mask: "#203731", homeJersey: "#203731", homeNumber: "#FFFFFF", homeOutline: "#FFB612", homePants: "#FFB612", awayNumber: "#203731", awayOutline: "#FFB612", awayPants: "#FFB612", socks: "#203731" }),
  HOU: T("HOU", "Houston", { primary: "#03202F", secondary: "#A71930", accent: "#FFFFFF", helmet: "#03202F", stripe: "#A71930", mask: "#03202F", homeJersey: "#03202F", homeNumber: "#FFFFFF", homeOutline: "#A71930", homePants: "#F4F4F2", awayNumber: "#03202F", awayOutline: "#A71930", awayPants: "#03202F", socks: "#03202F" }),
  IND: T("IND", "Indianapolis", { primary: "#002C5F", secondary: "#A2AAAD", accent: "#FFFFFF", helmet: "#F4F4F2", stripe: "#002C5F", mask: "#002C5F", homeJersey: "#002C5F", homeNumber: "#FFFFFF", homeOutline: "#A2AAAD", homePants: "#F4F4F2", awayNumber: "#002C5F", awayOutline: "#A2AAAD", awayPants: "#F4F4F2", socks: "#002C5F" }),
  JAX: T("JAX", "Jacksonville", { primary: "#006778", secondary: "#D7A22A", accent: "#101820", helmet: "#101820", stripe: "#006778", mask: "#101820", homeJersey: "#006778", homeNumber: "#FFFFFF", homeOutline: "#D7A22A", homePants: "#F4F4F2", awayNumber: "#006778", awayOutline: "#D7A22A", awayPants: "#101820", socks: "#101820" }),
  KC: T("KC", "Kansas City", { primary: "#E31837", secondary: "#FFB81C", accent: "#FFFFFF", helmet: "#E31837", stripe: "#F4F4F2", mask: "#F4F4F2", homeJersey: "#E31837", homeNumber: "#FFFFFF", homeOutline: "#FFB81C", homePants: "#F4F4F2", awayNumber: "#E31837", awayOutline: "#FFB81C", awayPants: "#E31837", socks: "#E31837" }),
  LV: T("LV", "Las Vegas", { primary: "#000000", secondary: "#A5ACAF", accent: "#FFFFFF", helmet: "#A5ACAF", stripe: "#111111", mask: "#111111", homeJersey: "#111111", homeNumber: "#FFFFFF", homeOutline: "#A5ACAF", homePants: "#A5ACAF", awayNumber: "#111111", awayOutline: "#A5ACAF", awayPants: "#A5ACAF", socks: "#111111" }),
  LAC: T("LAP", "Los Angeles Powder", { primary: "#0080C6", secondary: "#FFC20E", accent: "#002A5E", helmet: "#F4F4F2", stripe: "#0080C6", mask: "#002A5E", homeJersey: "#0080C6", homeNumber: "#FFFFFF", homeOutline: "#FFC20E", homePants: "#F4F4F2", awayNumber: "#0080C6", awayOutline: "#FFC20E", awayPants: "#FFC20E", socks: "#0080C6" }),
  LAR: T("LAR", "Los Angeles Royal", { primary: "#003594", secondary: "#FFA300", accent: "#FFD100", helmet: "#003594", stripe: "#FFA300", mask: "#003594", homeJersey: "#003594", homeNumber: "#FFFFFF", homeOutline: "#FFA300", homePants: "#FFD100", awayNumber: "#003594", awayOutline: "#FFA300", awayPants: "#FFD100", socks: "#003594" }),
  MIA: T("MIA", "Miami", { primary: "#008E97", secondary: "#FC4C02", accent: "#005778", helmet: "#F4F4F2", stripe: "#008E97", mask: "#008E97", homeJersey: "#008E97", homeNumber: "#FFFFFF", homeOutline: "#FC4C02", homePants: "#F4F4F2", awayNumber: "#008E97", awayOutline: "#FC4C02", awayPants: "#F4F4F2", socks: "#008E97" }),
  MIN: T("MIN", "Minnesota", { primary: "#4F2683", secondary: "#FFC62F", accent: "#FFFFFF", helmet: "#4F2683", stripe: "#FFC62F", mask: "#4F2683", homeJersey: "#4F2683", homeNumber: "#FFFFFF", homeOutline: "#FFC62F", homePants: "#F4F4F2", awayNumber: "#4F2683", awayOutline: "#FFC62F", awayPants: "#4F2683", socks: "#4F2683" }),
  NE: T("NE", "New England", { primary: "#002244", secondary: "#C60C30", accent: "#B0B7BC", helmet: "#B0B7BC", stripe: "#002244", mask: "#002244", homeJersey: "#002244", homeNumber: "#FFFFFF", homeOutline: "#C60C30", homePants: "#F4F4F2", awayNumber: "#002244", awayOutline: "#C60C30", awayPants: "#002244", socks: "#002244" }),
  NO: T("NO", "New Orleans", { primary: "#D3BC8D", secondary: "#101820", accent: "#FFFFFF", helmet: "#CDAE5E", stripe: "#101820", mask: "#101820", homeJersey: "#101820", homeNumber: "#D3BC8D", homeOutline: "#FFFFFF", homePants: "#D3BC8D", awayNumber: "#101820", awayOutline: "#D3BC8D", awayPants: "#D3BC8D", socks: "#101820" }),
  NYG: T("NYB", "New York Blue", { primary: "#0B2265", secondary: "#A71930", accent: "#A5ACAF", helmet: "#0B2265", stripe: "#A71930", mask: "#A5ACAF", homeJersey: "#0B2265", homeNumber: "#FFFFFF", homeOutline: "#A71930", homePants: "#A5ACAF", awayNumber: "#0B2265", awayOutline: "#A71930", awayPants: "#A5ACAF", socks: "#0B2265" }),
  NYJ: T("NYGN", "New York Green", { primary: "#125740", secondary: "#FFFFFF", accent: "#000000", helmet: "#125740", stripe: "#F4F4F2", mask: "#F4F4F2", homeJersey: "#125740", homeNumber: "#FFFFFF", homeOutline: "#0b3a2a", homePants: "#F4F4F2", awayNumber: "#125740", awayOutline: "#0b3a2a", awayPants: "#125740", socks: "#125740" }),
  PHI: T("PHI", "Philadelphia", { primary: "#004C54", secondary: "#A5ACAF", accent: "#000000", helmet: "#004C54", stripe: "#A5ACAF", mask: "#111111", homeJersey: "#004C54", homeNumber: "#FFFFFF", homeOutline: "#111111", homePants: "#F4F4F2", awayNumber: "#004C54", awayOutline: "#111111", awayPants: "#004C54", socks: "#004C54" }),
  PIT: T("PIT", "Pittsburgh", { primary: "#101820", secondary: "#FFB612", accent: "#FFFFFF", helmet: "#101820", stripe: "#FFB612", mask: "#101820", homeJersey: "#101820", homeNumber: "#FFB612", homeOutline: "#101820", homePants: "#FFB612", awayNumber: "#101820", awayOutline: "#FFB612", awayPants: "#FFB612", socks: "#101820" }),
  SF: T("SF", "San Francisco", { primary: "#AA0000", secondary: "#B3995D", accent: "#FFFFFF", helmet: "#C9A445", stripe: "#AA0000", mask: "#8a8f99", homeJersey: "#AA0000", homeNumber: "#FFFFFF", homeOutline: "#111111", homePants: "#B3995D", awayNumber: "#AA0000", awayOutline: "#111111", awayPants: "#B3995D", socks: "#AA0000" }),
  SEA: T("SEA", "Seattle", { primary: "#002244", secondary: "#69BE28", accent: "#A5ACAF", helmet: "#002244", stripe: "#69BE28", mask: "#002244", homeJersey: "#002244", homeNumber: "#FFFFFF", homeOutline: "#69BE28", homePants: "#A5ACAF", awayNumber: "#002244", awayOutline: "#69BE28", awayPants: "#002244", socks: "#002244" }),
  TB: T("TB", "Tampa Bay", { primary: "#D50A0A", secondary: "#34302B", accent: "#FF7900", helmet: "#34302B", stripe: "#D50A0A", mask: "#111111", homeJersey: "#D50A0A", homeNumber: "#FFFFFF", homeOutline: "#34302B", homePants: "#34302B", awayNumber: "#D50A0A", awayOutline: "#34302B", awayPants: "#34302B", socks: "#D50A0A" }),
  TEN: T("TEN", "Tennessee", { primary: "#0C2340", secondary: "#4B92DB", accent: "#C8102E", helmet: "#0C2340", stripe: "#4B92DB", mask: "#0C2340", homeJersey: "#0C2340", homeNumber: "#FFFFFF", homeOutline: "#4B92DB", homePants: "#F4F4F2", awayNumber: "#0C2340", awayOutline: "#4B92DB", awayPants: "#0C2340", socks: "#0C2340" }),
  WAS: T("WAS", "Washington", { primary: "#5A1414", secondary: "#FFB612", accent: "#FFFFFF", helmet: "#5A1414", stripe: "#FFB612", mask: "#FFB612", homeJersey: "#5A1414", homeNumber: "#FFFFFF", homeOutline: "#FFB612", homePants: "#FFB612", awayNumber: "#5A1414", awayOutline: "#FFB612", awayPants: "#FFB612", socks: "#5A1414" }),
};

export const TEAM_KEYS = Object.keys(TEAMS).sort((a, b) => (TEAMS[a].label < TEAMS[b].label ? -1 : 1));

// Historical/relocated franchises used by classic Situations spots: colors and
// city labels only, zero logos, marks, or nicknames. Kept separate from
// TEAM_KEYS so the Daily's 32-team picker and opponent roll stay unchanged.
export const HISTORICAL_TEAMS = {
  STL: T("STL", "St. Louis", { primary: "#003594", secondary: "#FFA300", accent: "#FFD100", helmet: "#003594", stripe: "#FFA300", mask: "#003594", homeJersey: "#003594", homeNumber: "#FFFFFF", homeOutline: "#FFA300", homePants: "#FFD100", awayNumber: "#003594", awayOutline: "#FFA300", awayPants: "#FFD100", socks: "#003594" }),
  OAK: T("OAK", "Oakland", { ...TEAMS.LV, abbr: "OAK", label: "Oakland" }),
  SD: T("SD", "San Diego", { ...TEAMS.LAC, abbr: "SD", label: "San Diego" }),
};

// Shorthand or older league abbreviations that map to a current palette.
export const TEAM_ALIASES = {
  LA: "LAR",
  WSH: "WAS",
  JAC: "JAX",
  BLT: "BAL",
  CLV: "CLE",
  HST: "HOU",
  ARZ: "ARI",
};

export function teamByCode(code) {
  if (!code) return null;
  const k = String(code).toUpperCase();
  if (TEAMS[k]) return TEAMS[k];
  if (HISTORICAL_TEAMS[k]) return HISTORICAL_TEAMS[k];
  const mapped = TEAM_ALIASES[k];
  return mapped ? TEAMS[mapped] || HISTORICAL_TEAMS[mapped] || null : null;
}

// Designated home team for neutral-site Super Bowls in the Situations catalog.
const SUPER_BOWL_HOME = {
  "sb34-titans-one-yard-short": "STL",
  "sb36-patriots-no-timeouts-fg": "NE",
  "sb38-patriots-kasay-kickoff-fg": "NE",
  "sb51-patriots-down-19-falcons": "ATL",
  "sb57-eagles-q2-halftime-fg": "PHI",
  "sb58-chiefs-regulation-tying-fg": "KC",
};

// Whether a Situation is played at a neutral site (Super Bowl) rather than
// either team's home stadium (normal count, never road crowd noise).
export function situationNeutralSite(situation) {
  if (!situation) return false;
  return Boolean(SUPER_BOWL_HOME[situation.id] || /Super Bowl/i.test(situation.game || ""));
}

// Whether the offense in a Situation is the road team (away white jerseys) or
// the home team (dark jerseys, home stadium & endzones).
export function situationRoad(situation) {
  if (!situation) return false;
  if (SUPER_BOWL_HOME[situation.id]) return SUPER_BOWL_HOME[situation.id] !== situation.offense;
  const game = situation.game || "";
  const atIdx = game.indexOf(" at ");
  if (atIdx >= 0) {
    const host = game.slice(atIdx + 4).replace(/\s*\([^)]*\)\s*$/, "").trim().toLowerCase();
    const offTeam = teamByCode(situation.offense);
    const defTeam = teamByCode(situation.defense);
    const matches = (t) => {
      if (!t) return false;
      const city = t.label.replace(/\s+(Powder|Royal|Blue|Green)$/i, "").toLowerCase();
      return host.startsWith(city);
    };
    const offHost = matches(offTeam);
    const defHost = matches(defTeam);
    if (offHost !== defHost) return defHost;
  }
  return false;
}

// The team each playbook's coach runs (or ran) the system for.
export const PLAYBOOK_TEAMS = { shanahan: "SF", mcvay: "LAR", mccarthy: "PIT", reid: "KC", johnson: "CHI", macdonald: "SEA" };

export const KICKOFFS = { day: "1:00 day game", dusk: "4:25 late afternoon", night: "Prime-time night game" };

const AWAY_JERSEY = "#F3F2EE";

// A team dressed for one side of the ball: the home team in its dark jersey,
// the visitors in white.
export function uniform(team, home) {
  return {
    team: team.abbr,
    jersey: home ? team.homeJersey : AWAY_JERSEY,
    number: home ? team.homeNumber : team.awayNumber,
    outline: home ? team.homeOutline : team.awayOutline,
    pants: home ? team.homePants : team.awayPants,
    helmet: team.helmet,
    stripe: team.stripe,
    mask: team.mask,
    socks: team.socks,
    sleeve: home ? team.homeJersey : AWAY_JERSEY,
    trim: home ? team.secondary : team.primary,
  };
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

// The player's team hosts; the visitor and kickoff slot come from the game's
// seed, so the Daily looks the same for everyone. When `opponent` is passed
// (e.g. a real NFL Situation), both teams wear their own colors, including
// historical franchises such as STL.
// `road`: the player's team visits, so the opponent's stadium, crowd and
// colors are home and the offense wears away uniforms.
export function resolveTheme({ team, opponent, playbook, seedKey = "", kickoff, weather, road = false } = {}) {
  const ourTeam = teamByCode(team) || TEAMS[PLAYBOOK_TEAMS[playbook] || "PIT"];
  const ourKey = Object.keys(TEAMS).find((k) => TEAMS[k] === ourTeam) || Object.keys(HISTORICAL_TEAMS).find((k) => HISTORICAL_TEAMS[k] === ourTeam) || ourTeam.abbr;
  const h = hash(`${seedKey}|${ourKey}`);
  const others = TEAM_KEYS.filter((k) => k !== ourKey);
  const explicitOpp = teamByCode(opponent);
  const theirTeam = explicitOpp && explicitOpp !== ourTeam ? explicitOpp : TEAMS[others[h % others.length]];
  const theirKey = Object.keys(TEAMS).find((k) => TEAMS[k] === theirTeam) || Object.keys(HISTORICAL_TEAMS).find((k) => HISTORICAL_TEAMS[k] === theirTeam) || theirTeam.abbr;
  const homeKey = road ? theirKey : ourKey;
  const awayKey = road ? ourKey : theirKey;
  const roll = (h >>> 8) % 100;
  const time = KICKOFFS[kickoff] ? kickoff : roll < 45 ? "day" : roll < 70 ? "dusk" : "night";
  const home = road ? theirTeam : ourTeam;
  const away = road ? ourTeam : theirTeam;
  const wx = weather ? weather.kind : "clear";
  return {
    key: `${homeKey}|${awayKey}|${time}|${wx}`,
    homeKey,
    awayKey,
    home,
    away,
    time,
    weather: wx,
    offense: uniform(ourTeam, !road),
    defense: uniform(theirTeam, road),
    road,
  };
}
