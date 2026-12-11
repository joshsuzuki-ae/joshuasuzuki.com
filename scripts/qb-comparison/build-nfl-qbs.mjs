#!/usr/bin/env node
// Builds qb/js/comparison/nfl-qbs.js: one row of public on-field passing
// tendencies per NFL quarterback, from nflverse's open data releases.
//
//   node scripts/qb-comparison/build-nfl-qbs.mjs [season]
//
// Downloads (to a temp cache) the season's play-by-play, FTN charting and
// participation files plus the player-name table, aggregates regular-season
// dropbacks per quarterback and writes names and rates only. Sources and
// licenses are listed in SOURCES below and copied into the output file and
// qb/js/comparison/SOURCES.md.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const SEASON = Number(process.argv[2]) || 2025;
const MIN_DROPBACKS = 250;
const RELEASES = "https://github.com/nflverse/nflverse-data/releases/download";
const CACHE = process.env.QB_NFL_CACHE || path.join(os.tmpdir(), "qb1-nflverse");
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "qb", "js", "comparison", "nfl-qbs.js");

const FILES = {
  pbp: `pbp/play_by_play_${SEASON}.csv.gz`,
  ftn: `ftn_charting/ftn_charting_${SEASON}.csv`,
  participation: `pbp_participation/pbp_participation_${SEASON}.csv`,
  players: "players/players.csv",
};

const SOURCES = [
  {
    id: "pbp",
    name: "nflverse play-by-play",
    url: "https://github.com/nflverse/nflverse-data/releases/tag/pbp",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    attribution: "nflverse",
    fields: ["dropbacks", "attempts", "epaPerDropback", "airYards", "deepPct", "sackPct", "intPct", "offsidesPer100"],
  },
  {
    id: "ftn",
    name: "FTN charting",
    url: "https://github.com/nflverse/nflverse-data/releases/tag/ftn_charting",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    attribution: "FTN Data via nflverse",
    fields: ["checkdownPct", "throwawayPct", "riskPct", "blitzQuickPct"],
  },
  {
    id: "participation",
    name: "nflverse participation (2023 on: FTN)",
    url: "https://github.com/nflverse/nflverse-data/releases/tag/pbp_participation",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    attribution: "FTN Data via nflverse",
    fields: ["timeToThrow", "pressureSackPct", "blitzQuickPct"],
  },
  {
    id: "players",
    name: "nflverse players",
    url: "https://github.com/nflverse/nflverse-data/releases/tag/players",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    attribution: "nflverse",
    fields: ["name"],
  },
];

// A throw counts as out quickly against the blitz inside this many seconds.
const QUICK_SEC = 2.5;
const DEEP_YARDS = 20;
const FREE_PLAY_FLAGS = new Set(["Defensive Offside", "Neutral Zone Infraction", "Encroachment"]);

async function fetchFile(rel) {
  const dest = path.join(CACHE, rel.replace(/\//g, "__"));
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
  fs.mkdirSync(CACHE, { recursive: true });
  const res = await fetch(`${RELEASES}/${rel}`);
  if (!res.ok) throw new Error(`${rel}: HTTP ${res.status}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

async function lastUpdated(tag) {
  try {
    const res = await fetch(`${RELEASES}/${tag}/timestamp.json`);
    return res.ok ? (await res.json()).last_updated : null;
  } catch {
    return null;
  }
}

function parseLine(line) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

// Streams a CSV (optionally gzipped) as objects holding only `keep` columns.
async function* rows(file, keep) {
  let stream = fs.createReadStream(file);
  if (file.endsWith(".gz")) stream = stream.pipe(zlib.createGunzip());
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let cols = null;
  let pending = "";
  for await (const raw of rl) {
    const line = pending ? `${pending}\n${raw}` : raw;
    let quotes = 0;
    for (let i = 0; i < line.length; i++) if (line.charCodeAt(i) === 34) quotes++;
    if (quotes % 2) {
      pending = line;
      continue;
    }
    pending = "";
    const f = parseLine(line);
    if (!cols) {
      cols = keep.map((k) => {
        const i = f.indexOf(k);
        if (i < 0) throw new Error(`${path.basename(file)}: no column "${k}"`);
        return [k, i];
      });
      continue;
    }
    const o = {};
    for (const [k, i] of cols) o[k] = f[i];
    yield o;
  }
}

const yes = (v) => v === "1" || v === "TRUE";
const num = (v) => (v === "" || v === "NA" || v === undefined ? null : Number(v));
const round = (v, d) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
const pct = (a, b, d = 1) => (b ? round((100 * a) / b, d) : null);

async function main() {
  const paths = {};
  for (const [k, rel] of Object.entries(FILES)) paths[k] = await fetchFile(rel);

  // Charting and participation, keyed by game and play.
  const ftn = new Map();
  for await (const r of rows(paths.ftn, ["nflverse_game_id", "nflverse_play_id", "is_interception_worthy", "is_throw_away", "read_thrown", "n_blitzers"])) {
    ftn.set(`${r.nflverse_game_id}:${r.nflverse_play_id}`, { risky: yes(r.is_interception_worthy), away: yes(r.is_throw_away), read: r.read_thrown, blitz: (num(r.n_blitzers) || 0) > 0 });
  }
  const part = new Map();
  for await (const r of rows(paths.participation, ["nflverse_game_id", "play_id", "time_to_throw", "was_pressure"])) {
    part.set(`${r.nflverse_game_id}:${r.play_id}`, { ttt: num(r.time_to_throw), pressure: yes(r.was_pressure) });
  }

  const qbs = new Map();
  const qb = (id) => {
    if (!qbs.has(id)) {
      qbs.set(id, { id, dropbacks: 0, attempts: 0, sacks: 0, ints: 0, epaSum: 0, epaN: 0, airSum: 0, airN: 0, deep: 0, tttSum: 0, tttN: 0, pressured: 0, pressureSacks: 0, charted: 0, checkdowns: 0, throwaways: 0, risky: 0, blitzed: 0, blitzQuick: 0, snaps: 0, freePlays: 0 });
    }
    return qbs.get(id);
  };
  // Free plays (defensive offside, neutral zone infraction, encroachment) and
  // offensive snaps go to the quarterback with the most dropbacks for that
  // team in that game.
  const teamGames = new Map();
  const teamGame = (key) => {
    if (!teamGames.has(key)) teamGames.set(key, { dropbacks: new Map(), snaps: 0, freePlays: 0 });
    return teamGames.get(key);
  };

  const cols = ["game_id", "play_id", "season_type", "posteam", "defteam", "play_type", "play_type_nfl", "special", "qb_dropback", "two_point_attempt", "id", "sack", "complete_pass", "incomplete_pass", "interception", "air_yards", "qb_epa", "penalty", "penalty_type", "penalty_team"];
  for await (const r of rows(paths.pbp, cols)) {
    if (r.season_type !== "REG" || yes(r.two_point_attempt)) continue;
    const scrimmage = (r.play_type === "pass" || r.play_type === "run") && !yes(r.special);
    const tg = r.posteam && r.posteam !== "NA" ? teamGame(`${r.game_id}:${r.posteam}`) : null;
    if (tg && scrimmage) tg.snaps += 1;
    if (tg && yes(r.penalty) && FREE_PLAY_FLAGS.has(r.penalty_type) && r.penalty_team === r.defteam && (scrimmage || (r.play_type === "no_play" && r.play_type_nfl === "PENALTY"))) {
      tg.freePlays += 1;
      if (!scrimmage) tg.snaps += 1;
    }
    if (!yes(r.qb_dropback) || r.play_type !== "pass" || !r.id || r.id === "NA") continue;
    const q = qb(r.id);
    const key = `${r.game_id}:${r.play_id}`;
    const chart = ftn.get(key);
    const pp = part.get(key);
    const sack = yes(r.sack);
    const attempt = yes(r.complete_pass) || yes(r.incomplete_pass) || yes(r.interception);
    q.dropbacks += 1;
    const epa = num(r.qb_epa);
    if (epa !== null) {
      q.epaSum += epa;
      q.epaN += 1;
    }
    tg.dropbacks.set(r.id, (tg.dropbacks.get(r.id) || 0) + 1);
    if (sack) q.sacks += 1;
    if (pp && pp.pressure) {
      q.pressured += 1;
      if (sack) q.pressureSacks += 1;
    }
    if (chart && chart.blitz && (attempt || sack)) {
      q.blitzed += 1;
      if (attempt && pp && pp.ttt !== null && pp.ttt <= QUICK_SEC) q.blitzQuick += 1;
    }
    if (!attempt) continue;
    q.attempts += 1;
    if (yes(r.interception)) q.ints += 1;
    const air = num(r.air_yards);
    if (air !== null) {
      q.airSum += air;
      q.airN += 1;
      if (air >= DEEP_YARDS) q.deep += 1;
    }
    if (pp && pp.ttt !== null) {
      q.tttSum += pp.ttt;
      q.tttN += 1;
    }
    if (chart) {
      q.charted += 1;
      if (chart.read === "CHK") q.checkdowns += 1;
      if (chart.away) q.throwaways += 1;
      if (chart.risky || yes(r.interception)) q.risky += 1;
    }
  }
  for (const tg of teamGames.values()) {
    let top = null;
    for (const [id, n] of tg.dropbacks) if (!top || n > top[1]) top = [id, n];
    if (!top) continue;
    const q = qb(top[0]);
    q.snaps += tg.snaps;
    q.freePlays += tg.freePlays;
  }

  const names = new Map();
  for await (const r of rows(paths.players, ["gsis_id", "display_name"])) names.set(r.gsis_id, r.display_name);

  const out = [...qbs.values()]
    .filter((q) => q.dropbacks >= MIN_DROPBACKS && names.has(q.id))
    .sort((a, b) => b.dropbacks - a.dropbacks)
    .map((q) => ({
      name: names.get(q.id),
      dropbacks: q.dropbacks,
      attempts: q.attempts,
      epaPerDropback: round(q.epaSum / q.epaN, 3),
      airYards: round(q.airSum / q.airN, 2),
      deepPct: pct(q.deep, q.airN),
      timeToThrow: round(q.tttSum / q.tttN, 2),
      sackPct: pct(q.sacks, q.dropbacks),
      pressureSackPct: pct(q.pressureSacks, q.pressured),
      checkdownPct: pct(q.checkdowns, q.charted),
      throwawayPct: pct(q.throwaways, q.charted),
      riskPct: pct(q.risky, q.charted),
      intPct: pct(q.ints, q.attempts),
      blitzQuickPct: pct(q.blitzQuick, q.blitzed),
      offsidesPer100: pct(q.freePlays, q.snaps, 2),
    }));
  if (out.length < 20) throw new Error(`Only ${out.length} quarterbacks qualified; refusing to write.`);
  for (const q of out) for (const [k, v] of Object.entries(q)) if (v === null || (typeof v === "number" && !Number.isFinite(v))) throw new Error(`${q.name}: no ${k}`);

  const updated = {};
  for (const s of SOURCES) updated[s.id] = await lastUpdated(s.url.split("/").pop());
  const sources = SOURCES.map((s) => ({ ...s, updated: updated[s.id] }));

  const lines = [
    "// Generated by scripts/qb-comparison/build-nfl-qbs.mjs. Do not edit by hand.",
    "//",
    `// NFL quarterbacks' passing tendencies, ${SEASON} regular season (${MIN_DROPBACKS}+ dropbacks):`,
    "// names and public on-field statistics only.",
    "//",
    "// Sources and licenses:",
    ...sources.map((s) => `//   ${s.name}: ${s.url} (${s.license}, credit "${s.attribution}")`),
    "//",
    "// This table is adapted from those releases and is itself shared under",
    "// CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).",
    "// Column definitions: qb/js/comparison/SOURCES.md.",
    "",
    `export const NFL_SEASON = ${SEASON};`,
    `export const NFL_MIN_DROPBACKS = ${MIN_DROPBACKS};`,
    `export const NFL_DATA_LICENSE = "CC BY-SA 4.0";`,
    `export const NFL_CREDIT = "NFL stats: nflverse and FTN Data via nflverse (CC BY-SA 4.0), ${SEASON} regular season.";`,
    "",
    `export const NFL_SOURCES = ${JSON.stringify(sources, null, 2)};`,
    "",
    "export const NFL_QBS = [",
    ...out.map((q) => `  ${JSON.stringify(q)},`),
    "];",
    "",
  ];
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, lines.join("\n"));
  console.log(`Wrote ${out.length} quarterbacks to ${path.relative(process.cwd(), OUT)}`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
