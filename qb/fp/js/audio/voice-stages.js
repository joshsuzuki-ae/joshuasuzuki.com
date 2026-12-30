// Decodes speech for the part of the down that is coming: the huddle's while
// in the huddle, the line's once the huddle breaks, and little after the snap.
// What is said and not prepared is decoded when asked for, in a few ms.
import { qbIds } from "../../../js/audio/lexicon.js";
import { extrasAhead, linesAhead } from "./ahead.js";

// Every "hut" and "spike", in each tier: the tier can rise on the snap
// itself, and a spike can come between downs.
export const ALWAYS_LIGHT = /^q\.(hut|spike)(\.|@|$)/;
export const VOICE_SECONDS = 40;
export const VOICE_SPARE = 3; // seconds held beside what is prepared
export const VOICE_LEAST = 20; // seconds kept in all, so lines said each down stay
const LINE_BUDGET = 20; // seconds of lines prepared at the line
const HUDDLE = new Set(["call", "recall", "relay"]);

// "huddle", "line" or "over".
export function stageOf(app) {
  const s = app && app.state;
  if (!s || s.phase !== "presnap") return "over";
  return app.flow && HUDDLE.has(app.flow.stage) ? "huddle" : "line";
}

// hosted.takes, voices.cost. Returns the clips to hold for this stage.
export function stagedLines(app, { takes, cost, has }) {
  const s = app.state;
  const where = stageOf(app);
  if (where === "over") return [];
  const { lines, relays, calls, callOpts } = linesAhead(s, app.flow, has);
  const slides = [qbIds.slide(-1), qbIds.slide(1)];
  // linesAhead opens with the huddle's break and the Mike.
  if (where === "huddle") return [...new Set([...takes({ relays, calls, callOpts }), ...takes({ lines: lines.slice(0, 2) })])];
  const first = takes({ lines: [...lines.slice(0, 5), ...slides] });
  const out = new Set(first);
  // (A coach still talking at the line holds his own words.)
  let left = LINE_BUDGET - cost(first);
  const extras = extrasAhead(s, has);
  for (const id of takes({ lines: [...extras.slice(0, 2), ...lines.slice(5), ...extras.slice(2)] })) {
    if (out.has(id)) continue;
    const c = cost([id]);
    if (c > left) continue;
    left -= c;
    out.add(id);
  }
  return [...out];
}
