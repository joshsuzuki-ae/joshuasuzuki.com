// What the film-room menus show, read from the game's own data. Nothing here
// touches a game in progress: diagrams are drawn from throwaway snaps.
import { KNOBS } from "../../../js/sim/knobs.js";
import { createGame, startSnap, buildScenario, rollWeather } from "../../../js/sim/game.js";
import { createRng } from "../../../js/sim/rng.js";
import { CENTER_X, downLabel } from "../../../js/sim/field.js";
import { PLAYBOOKS, PLAYBOOK_ORDER, bookPackages, formationWord, mechanicBlurb } from "../../../js/sim/playbooks.js";
import { CONCEPTS } from "../../../js/sim/offense.js";
import { playDiagram } from "../play-card.js";
import { teamLook } from "../situation-words.js";

export const pad = (n) => String(n).padStart(2, "0");

export const team = (t) => ({ code: t.abbr, ...teamLook(t) });

export function matchup(theme) {
  const us = team(theme.road ? theme.away : theme.home);
  const them = team(theme.road ? theme.home : theme.away);
  return { us, them, road: !!theme.road, time: theme.time };
}

export const downText = (sc) => `${downLabel(sc.down)} & ${sc.los + sc.togo >= 100 ? "Goal" : Math.max(1, Math.round(sc.togo))}`;
export function spot(los) {
  const y = Math.round(los);
  return y === 50 ? "Midfield" : y < 50 ? `Own ${Math.max(1, y)}` : `Opp ${Math.max(1, 100 - y)}`;
}
export function scoreText(sc) {
  if (!Number.isFinite(sc.us) || !Number.isFinite(sc.them)) return "";
  const d = sc.us - sc.them;
  return d === 0 ? `Tied ${sc.us}–${sc.them}` : `${d > 0 ? "Up" : "Down"} ${Math.abs(d)}`;
}
export const callName = (sc) => (sc.play && sc.play.name) || (CONCEPTS[sc.concept] && CONCEPTS[sc.concept].name) || "";
export const formName = (sc) => (sc.formation ? formationWord(sc.book, sc.formation) : "");

export function weatherText(w) {
  if (!w) return "Clear";
  const name = { clear: "Clear", wind: "Windy", rain: "Rain", snow: "Snow" }[w.kind] || "Clear";
  return w.mph >= 5 ? `${name} · ${Math.round(w.mph)} mph` : name;
}

const scratch = (book, dateKey = "2026-01-01") =>
  createGame("daily", KNOBS, { dateKey, prebuilt: { scenarios: [], weather: rollWeather(createRng(`daily:${dateKey}`)) }, playbook: book });

export function diagramOf(state, scenario = null) {
  try {
    return state ? playDiagram(state, scenario) : null;
  } catch {
    return null;
  }
}

const cache = new Map();
export function diagramFor(sc) {
  if (!sc) return null;
  const key = `${sc.book}:${sc.seed}:${sc.concept}:${sc.formation}`;
  if (!cache.has(key)) {
    let d = null;
    try {
      const copy = { ...sc, analysis: null, analysisPromise: null };
      d = diagramOf(startSnap(scratch(sc.book), copy), copy);
    } catch {
      d = null;
    }
    cache.set(key, d);
  }
  return cache.get(key);
}

const TYPES = { quick: "Quick", dropback: "Dropback", pa: "Play action", rpo: "RPO", screen: "Screen", trick: "Trick", run: "Run" };
const LEVELS = ["", "Approachable", "Demanding", "Expert"];

// The call that says most about each book on a diagram.
const SIGNATURE = { shanahan: "yankee", mcvay: "dagger", mccarthy: "drive", reid: "mesh", johnson: "flood" };
const books = new Map();
export function bookInfo(id) {
  if (books.has(id)) return books.get(id);
  const b = PLAYBOOKS[id];
  const pkgs = bookPackages(id);
  const seen = new Set();
  const calls = [];
  for (const p of b.plays) {
    const pkg = pkgs.find((k) => k.p1 === p.concept && !seen.has(k.p1));
    if (!pkg) continue;
    seen.add(pkg.p1);
    const sc = buildScenario(createRng(11), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: id, dir: 1, package: pkg });
    calls.push({ name: pkg.play.name, type: TYPES[p.type] || p.type, kind: p.type, form: formationWord(id, pkg.formation), sc });
  }
  const t = b.tendencies;
  const info = {
    id,
    name: b.displayName,
    short: b.displayName.replace(/-style$/, ""),
    identity: b.identity,
    style: b.qbStyle,
    level: LEVELS[b.difficulty] || "",
    difficulty: b.difficulty,
    colors: b.colors,
    traits: b.mechanics.map(mechanicBlurb),
    tendencies: [
      ["Under center", t.underCenter],
      ["Play action", t.playAction],
      ["Motion", t.motion],
      ...(t.rpo ? [["RPO", t.rpo]] : []),
    ],
    personnel: Object.entries(b.personnelWeights).sort((a, c) => c[1] - a[1]),
    calls,
    // The call that says most about the book: a play-action or dropback shot where there is one.
    lead: calls.find((c) => c.sc.concept === SIGNATURE[id]) || calls.find((c) => c.kind === "pa") || calls[0],
  };
  books.set(id, info);
  return info;
}

export const allBooks = () => PLAYBOOK_ORDER.map(bookInfo);
