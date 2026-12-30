// What is likely to be said on this down, so its clips are decoded before
// they are needed. Anything else is decoded when asked for.
import { HARD_COUNT_IDS, qbIds } from "../../../js/audio/lexicon.js";
import { intensityTier } from "../../../js/audio/plan.js";
import { codeFor, dummyCodes, killWord } from "../../../js/sim/audible-codes.js";
import { mikeCandidates } from "../../../js/sim/engine.js";
import { lateClose, startSnap } from "../../../js/sim/game.js";
import { createRng } from "../../../js/sim/rng.js";
import { callScript, callTokens, relayTokens } from "../../../js/app/call-flow.js";
import { momentMood } from "../../../js/ui/daily-moment.js";

const mikeId = (num, has) => (has(qbIds.mike(num)) ? qbIds.mike(num) : qbIds.mike(54));

// Arguments for the engine's hosted.takes().
export function linesAhead(s, flow, has = () => true) {
  const count = s.silent ? "silent" : s.snapCount;
  const book = s.book && s.book.id;
  const mike = (num) => mikeId(num, has);
  const defense = s.defense || [];
  const first = defense.find((d) => d.role === "MIKE");
  const lines = [qbIds.breakHuddle(count)];
  if (first) lines.push(mike(first.num));
  lines.push("q.cadence.green19", "q.cadence.blue80", qbIds.killWord(killWord(book)));
  for (const k of s.audibles || []) {
    const code = codeFor(book, k);
    if (code) lines.push(qbIds.code(code));
  }
  lines.push(qbIds.maxProtect(true), qbIds.maxProtect(false), ...HARD_COUNT_IDS);
  for (const d of defense) if (d !== first && d.pos === "LB") lines.push(mike(d.num));

  const heard = flow && flow.script && flow.script.lines;
  const relays = flow && flow.plan && flow.plan.huddle && (flow.relayCall || heard) ? [relayTokens(flow.relayCall || heard, count)] : [];
  return { lines, relays, calls: heard ? [heard] : [], callOpts: { down: s.down, togo: s.togo, goal: s.los + s.togo >= 100 } };
}

// The dummy calls this down would give first, read off dice of our own made
// as the snap's are (sim/engine.js, "dummy"). A wrong guess costs nothing
// but the decode.
export function dummiesAhead(s, n = 2) {
  if (!s.setup || s.setup.seed === undefined) return [];
  const codes = dummyCodes(s.book && s.book.id);
  if (!codes.length) return [];
  const dice = createRng(`${s.setup.seed ?? 1}:line`);
  const noise = (s.knobs && s.knobs.crowdNoise) || 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(dice.pick(codes));
    // A bust draws an unknown number of times.
    if (dice.chance(noise * 0.06)) break;
    dice.chance(0.45 * (i ? 0.3 : 1));
  }
  return out;
}

// Less likely lines, most likely first: the first dummy call, the next man
// the Mike key walks to, then the second dummy call and the other men who
// can be pointed out.
export function extrasAhead(s, has = () => true) {
  if (!s || !Array.isArray(s.defense) || !s.setup) return [];
  const men = mikeCandidates(s);
  const at = men.findIndex((d) => d.id === s.mikeId);
  const walk = [];
  for (let k = 1; k <= men.length; k++) {
    const step = k % 2 ? (k + 1) / 2 : -k / 2;
    const d = men[(((at + step) % men.length) + men.length) % men.length];
    if (d.id === s.mikeId) continue;
    walk.push(mikeId(d.num, has));
  }
  const dummies = dummiesAhead(s).map((c) => qbIds.code(c));
  return [...new Set([...dummies.slice(0, 1), ...walk.slice(0, 1), ...dummies.slice(1), ...walk.slice(1)])];
}

// Which Daily snap comes next, once this one is over. -1 when there is none
// to look for. (A delay of game replays the down, so that waits to be recorded.)
export function nextSlot(app) {
  const g = app && app.game;
  const s = app && app.state;
  if (!g || g.mode !== "daily" || g.over || !g.options || !g.knobs || !Array.isArray(g.scenarios)) return -1;
  if (!s || s.phase !== "dead" || !app.scenario || app.wristband) return -1;
  if (app.lastEntry) return g.index;
  if (g.scenarios[g.index] !== app.scenario || !s.result || s.result.kind === "delay") return -1;
  return g.index + 1 < g.total ? g.index + 1 : -1;
}

// What the next Daily down opens with, from a snap built and thrown away.
// (A snap not yet keyed may be replaced; then this was only a guess.)
export function nextAhead(game, sc) {
  const s = startSnap(game, sc);
  const goal = s.los + s.togo >= 100;
  const tier = intensityTier({ down: s.down, redZone: sc.los >= 80, goal, lateClose: lateClose(sc), ...momentMood(sc) });
  const calls = [callScript(callTokens(s.call)).lines];
  return { calls, callOpts: { down: s.down, togo: s.togo, goal, tier } };
}
