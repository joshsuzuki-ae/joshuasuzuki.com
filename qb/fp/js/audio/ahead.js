// What is likely to be said on this down, so its clips are decoded before
// they are needed. Anything else is decoded when asked for.
import { HARD_COUNT_IDS, qbIds } from "../../../js/audio/lexicon.js";
import { codeFor, killWord } from "../../../js/sim/audible-codes.js";
import { relayTokens } from "../../../js/app/call-flow.js";

// Arguments for the engine's hosted.takes().
export function linesAhead(s, flow, has = () => true) {
  const count = s.silent ? "silent" : s.snapCount;
  const book = s.book && s.book.id;
  const mike = (num) => (has(qbIds.mike(num)) ? qbIds.mike(num) : qbIds.mike(54));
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
